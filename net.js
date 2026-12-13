const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];
const ICE_GATHER_TIMEOUT_MS = 2500;
const CONNECT_TIMEOUT_MS = 15000;
const PING_INTERVAL_MS = 2000;

function encodeSdp(desc) {
  return btoa(JSON.stringify({ type: desc.type, sdp: desc.sdp }));
}

function decodeSdp(text) {
  const trimmed = text.trim();
  const raw = trimmed.startsWith('{') ? trimmed : atob(trimmed);
  const parsed = JSON.parse(raw);
  if (!parsed || (parsed.type !== 'offer' && parsed.type !== 'answer') || typeof parsed.sdp !== 'string') {
    throw new Error('Invalid SDP payload.');
  }
  return parsed;
}

function waitForIceComplete(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(cleanup, ICE_GATHER_TIMEOUT_MS);
    function onChange() {
      if (pc.iceGatheringState === 'complete') cleanup();
    }
    function cleanup() {
      window.clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    }
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

/**
 * WebRTC data-channel jam transport (no audio/video tracks; copy-paste SDP with STUN).
 */
export function createNetJam({ allowedFreqs, onRemotePluck, onStatus, onRtt }) {
  const allowedSet = new Set(allowedFreqs);
  const pendingPings = new Map();

  let pc = null;
  let channel = null;
  let pingTimer = null;
  let connectTimer = null;
  let pingSeq = 0;

  function clearTimers() {
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
    if (connectTimer !== null) {
      window.clearTimeout(connectTimer);
      connectTimer = null;
    }
    pendingPings.clear();
  }

  function close() {
    clearTimers();
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors on already-closed channels.
      }
      channel = null;
    }
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore close errors.
      }
      pc = null;
    }
    onRtt(null);
  }

  function reportFail(detail) {
    clearTimers();
    onRtt(null);
    onStatus(`${detail} Strict networks or symmetric NATs may need a TURN relay.`);
  }

  function sendJson(obj) {
    if (channel && channel.readyState === 'open') {
      channel.send(JSON.stringify(obj));
    }
  }

  function handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'ping' && Number.isInteger(msg.id)) {
      sendJson({ t: 'pong', id: msg.id });
      return;
    }

    if (msg.t === 'pong' && Number.isInteger(msg.id)) {
      const sentAt = pendingPings.get(msg.id);
      if (sentAt !== undefined) {
        pendingPings.delete(msg.id);
        onRtt(Math.round(performance.now() - sentAt));
      }
      return;
    }

    if (
      msg.t === 'pluck' &&
      typeof msg.f === 'number' &&
      Number.isFinite(msg.f) &&
      allowedSet.has(msg.f) &&
      typeof msg.v === 'number' &&
      Number.isFinite(msg.v)
    ) {
      const velocity = Math.max(0, Math.min(1, msg.v));
      onRemotePluck(msg.f, velocity);
    }
  }

  function attachChannel(ch) {
    channel = ch;
    channel.onopen = () => {
      if (connectTimer !== null) {
        window.clearTimeout(connectTimer);
        connectTimer = null;
      }
      onStatus('Connected (data channel open).');
      pingTimer = window.setInterval(() => {
        if (!channel || channel.readyState !== 'open') return;
        pingSeq += 1;
        pendingPings.set(pingSeq, performance.now());
        if (pendingPings.size > 10) {
          const oldest = pendingPings.keys().next().value;
          pendingPings.delete(oldest);
        }
        sendJson({ t: 'ping', id: pingSeq });
      }, PING_INTERVAL_MS);
    };
    channel.onclose = () => {
      clearTimers();
      onRtt(null);
      onStatus('Disconnected.');
    };
    channel.onerror = () => {
      reportFail('Data channel error.');
    };
    channel.onmessage = (e) => {
      if (typeof e.data === 'string') {
        handleMessage(e.data);
      }
    };
  }

  function createPeer() {
    close();
    pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pc.onconnectionstatechange = () => {
      if (!pc) return;
      if (pc.connectionState === 'failed') {
        reportFail('WebRTC connection failed.');
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (!pc) return;
      if (pc.iceConnectionState === 'failed') {
        reportFail('ICE negotiation failed.');
      }
    };
    return pc;
  }

  function armConnectTimeout() {
    if (connectTimer !== null) window.clearTimeout(connectTimer);
    connectTimer = window.setTimeout(() => {
      if (!channel || channel.readyState !== 'open') {
        reportFail('Connection timed out.');
      }
    }, CONNECT_TIMEOUT_MS);
  }

  async function createOffer() {
    const peer = createPeer();
    // Unordered + zero retransmits drops stale packets instead of stalling behind head-of-line retries.
    attachChannel(peer.createDataChannel('jam', { ordered: false, maxRetransmits: 0 }));
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await waitForIceComplete(peer);
    onStatus('Offer ready. Send it to your partner, then paste their Answer.');
    return encodeSdp(peer.localDescription);
  }

  async function acceptOffer(offerText) {
    const remote = decodeSdp(offerText);
    if (remote.type !== 'offer') throw new Error('Expected an offer.');
    const peer = createPeer();
    peer.ondatachannel = (e) => attachChannel(e.channel);
    await peer.setRemoteDescription(remote);
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    await waitForIceComplete(peer);
    armConnectTimeout();
    onStatus('Answer ready. Send it back to the host.');
    return encodeSdp(peer.localDescription);
  }

  async function acceptAnswer(answerText) {
    if (!pc) throw new Error('Create an offer first.');
    const remote = decodeSdp(answerText);
    if (remote.type !== 'answer') throw new Error('Expected an answer.');
    await pc.setRemoteDescription(remote);
    armConnectTimeout();
    onStatus('Connecting...');
  }

  function sendPluck(freq, velocity) {
    sendJson({ t: 'pluck', f: freq, v: velocity });
  }

  return {
    createOffer,
    acceptOffer,
    acceptAnswer,
    sendPluck,
    close,
  };
}
