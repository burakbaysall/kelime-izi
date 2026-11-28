'use strict';

const RoomRelay = (() => {
  const endpoint='wss://broker.emqx.io:8084/mqtt';
  const encoder=new TextEncoder();
  const decoder=new TextDecoder();
  const address=value=>typeof value==='string' && /^(host|[a-f0-9-]{36})$/.test(value);
  const base64=data=>btoa(String.fromCharCode(...new Uint8Array(data)));
  const bytes=value=>Uint8Array.from(atob(value),character=>character.charCodeAt(0));

  function emitter() {
    const listeners=new Map();
    return {
      on(name,handler) {
        if (!listeners.has(name)) listeners.set(name,[]);
        listeners.get(name).push(handler);
      },
      emit(name,...args) {
        for(const handler of listeners.get(name)??[]) handler(...args);
      }
    };
  }

  async function credentials(code) {
    const secret=await crypto.subtle.importKey('raw',encoder.encode(code),'PBKDF2',false,['deriveBits']);
    const bits=await crypto.subtle.deriveBits({
      name:'PBKDF2',hash:'SHA-256',iterations:100000,salt:encoder.encode('kelime-izi-rooms-v1')
    },secret,512);
    const material=new Uint8Array(bits);
    const topic=Array.from(material.slice(0,32),value=>value.toString(16).padStart(2,'0')).join('');
    const key=await crypto.subtle.importKey('raw',material.slice(32),'AES-GCM',false,['encrypt','decrypt']);
    return {topic:'kelime-izi/v1/'+topic,key};
  }

  function connect(code,role) {
    const events=emitter();
    const id=role==='host'?'host':crypto.randomUUID();
    const wires=new Map();
    const seen=new Set();
    let client, room, alive=true, closing=false, subscribed=false, sent=Promise.resolve(), received=Promise.resolve();
    const instance={on:events.on,connect:guestConnect,destroy};

    function send(to,kind,value) {
      sent=sent.then(async()=>{
        if (!room || !client || !alive) return;
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const packet={id:crypto.randomUUID(),from:id,to,kind,value};
        const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},room.key,encoder.encode(JSON.stringify(packet)));
        client.publish(room.topic+'/'+to,base64(iv)+'.'+base64(encrypted),{qos:1,retain:false});
      }).catch(error=>events.emit('error',error));
    }

    function makeWire(remote,label) {
      const wireEvents=emitter();
      let open=false, closed=false, lastActive=Date.now();
      const interval=setInterval(()=>{
        if (Date.now()-lastActive>32000) finish(false);
        else if (open) send(remote,'heartbeat');
        else if (role==='guest') send(remote,'open',label);
      },7000);
      function finish(notify) {
        if (closed) return;
        closed=true;
        if (notify) send(remote,'close');
        clearInterval(interval);
        open=false;
        wires.delete(remote);
        wireEvents.emit('close');
      }
      const wire={
        on:wireEvents.on,label,get open(){return open;},
        send(message){if(open)send(remote,'data',message);},
        close(){finish(true);},
        drop(){finish(false);},
        enter() {
          if (open||closed) return;
          open=true;
          wireEvents.emit('open');
        },
        receive(packet) {
          if (closed) return;
          lastActive=Date.now();
          if (packet.kind==='close') finish(false);
          else if(packet.kind==='accepted') wire.enter();
          else if(open && packet.kind==='data') wireEvents.emit('data',packet.value);
        }
      };
      wires.set(remote,wire);
      return wire;
    }

    function guestConnect(label) {
      const wire=makeWire('host',label);
      send('host','open',label);
      return wire;
    }

    async function onPacket(payload) {
      if(!alive||!room||payload.length>20000) return;
      const parts=payload.toString().split('.');
      if(parts.length!==2) return;
      let packet;
      try {
        const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(parts[0])},room.key,bytes(parts[1]));
        packet=JSON.parse(decoder.decode(plaintext));
      } catch {return;}
      if (!alive || !packet || packet.to!==id || !address(packet.from) || !address(packet.id) ||
        seen.has(packet.id) || (role==='guest' ? packet.from!=='host' : packet.from==='host')) return;
      seen.add(packet.id);
      if(seen.size>256) seen.delete(seen.values().next().value);
      let wire=wires.get(packet.from);
      if(role==='host'&&packet.kind==='open'){
        send(packet.from,'accepted');
        if (!wire) {
          wire=makeWire(packet.from,packet.value);
          events.emit('connection',wire);
          wire.enter();
        }
      }
      wire?.receive(packet);
    }

    function destroy() {
      if (!alive || closing) return;
      closing=true;
      for(const wire of [...wires.values()]) wire.drop();
      sent.finally(()=>{
        alive=false;
        client?.end();
      });
    }

    credentials(code).then(derived=>{
      if(!alive || closing) return;
      room=derived;
      client=mqtt.connect(endpoint,{clean:true,connectTimeout:10000,reconnectPeriod:2000,keepalive:20});
      client.on('connect',()=>{
        client.subscribe(room.topic+'/'+id,{qos:1},error=>{
          if(error) events.emit('error',error);
          else if(!subscribed && alive) {
            subscribed=true;
            events.emit('open');
          }
        });
      });
      client.on('message',(_topic,payload)=>{
        received=received.then(()=>onPacket(payload)).catch(()=>{});
      });
      client.on('error',error=>{if(!subscribed) events.emit('error',error);});
    }).catch(error=>events.emit('error',error));
    return instance;
  }
  return {connect};
})();
