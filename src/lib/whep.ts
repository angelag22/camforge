// Minimal WHEP (WebRTC-HTTP Egress Protocol) client — browser only. Plays the
// sub-second WebRTC tier of a MediaMTX relay path. Used for the FOCUSED view;
// the many-tile grid stays on snapshots/HLS (WebRTC doesn't fan out cheaply).
// Falls back to HLS at the call site if this throws.

export interface WhepSession {
  close: () => void;
}

export async function playWhep(
  video: HTMLVideoElement,
  whepUrl: string,
): Promise<WhepSession> {
  const pc = new RTCPeerConnection({ iceServers: [] });
  // Any failure below must tear down the peer connection, not just a non-2xx.
  try {
    pc.addTransceiver("video", { direction: "recvonly" });
    pc.addTransceiver("audio", { direction: "recvonly" }); // stripped upstream; stays inactive

    const stream = new MediaStream();
    pc.ontrack = (e) => {
      stream.addTrack(e.track);
      video.srcObject = stream;
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    // Non-trickle: wait for ICE gathering (fast on localhost) so the offer is
    // complete before we POST it.
    await new Promise<void>((resolve) => {
      if (pc.iceGatheringState === "complete") return resolve();
      const check = () => {
        if (pc.iceGatheringState === "complete") {
          pc.removeEventListener("icegatheringstatechange", check);
          resolve();
        }
      };
      pc.addEventListener("icegatheringstatechange", check);
      setTimeout(resolve, 1500);
    });

    const res = await fetch(whepUrl, {
      method: "POST",
      headers: { "Content-Type": "application/sdp" },
      body: pc.localDescription?.sdp ?? offer.sdp,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`WHEP ${res.status}`);
    const answer = await res.text();
    await pc.setRemoteDescription({ type: "answer", sdp: answer });

    return { close: () => pc.close() };
  } catch (e) {
    pc.close();
    throw e;
  }
}
