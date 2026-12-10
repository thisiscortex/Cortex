const { spawn } = require('node:child_process');

if (!process.versions.electron) {
  const env = { ...process.env, CORTEX_READ_ALOUD_ELECTRON: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [__filename], { env, stdio: 'inherit', windowsHide: true });
  const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
  child.once('close', (code) => { clearTimeout(timer); process.exitCode = code ?? 1; });
  child.once('error', (error) => { clearTimeout(timer); console.error(error); process.exitCode = 1; });
} else {
  const { app, BrowserWindow } = require('electron');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const origin = process.env.CORTEX_READ_ALOUD_ORIGIN;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-read-aloud-live-'));
  app.setPath('userData', profile);
  app.setPath('sessionData', path.join(profile, 'session'));
  app.on('window-all-closed', () => {});

  app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } });
    try {
      if (!origin) throw new Error('CORTEX_READ_ALOUD_ORIGIN is required');
      await window.loadURL(origin);
      const result = await window.webContents.executeJavaScript(`(async () => {
        const peer = new RTCPeerConnection();
        const inputContext = new AudioContext({ sampleRate: 48000 });
        const oscillator = inputContext.createOscillator();
        const gain = inputContext.createGain();
        const destination = inputContext.createMediaStreamDestination();
        gain.gain.value = 0;
        oscillator.connect(gain); gain.connect(destination); oscillator.start();
        await inputContext.resume();
        peer.addTrack(destination.stream.getAudioTracks()[0], destination.stream);
        const channel = peer.createDataChannel('oai-events');
        let remoteTrack = false;
        let responseDone = false;
        const eventTypes = new Set();
        peer.ontrack = (event) => { if (event.track.kind === 'audio') remoteTrack = true; };
        channel.onmessage = (event) => {
          try {
            const type = JSON.parse(event.data).type;
            if (typeof type === 'string') eventTypes.add(type);
            if (type === 'response.done') responseDone = true;
          } catch {}
        };
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        const operationId = crypto.randomUUID();
        const startResponse = await fetch('/api/voice/read-aloud', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'start', operationId, sdp: offer.sdp }),
        });
        const started = await startResponse.json();
        if (!startResponse.ok) throw new Error(started.error || 'Read Aloud start failed');
        const incidentId = startResponse.headers.get('x-cortex-feature-incident');
        const incidentTarget = JSON.parse(startResponse.headers.get('x-cortex-feature-target') || 'null');
        if (!incidentId || incidentTarget?.feature !== 'read-aloud' || incidentTarget?.operationId !== operationId) {
          throw new Error('Read Aloud start omitted its diagnostic incident');
        }
        await peer.setRemoteDescription({ type: 'answer', sdp: started.answerSdp });
        const connectedBy = Date.now() + 12000;
        while ((peer.connectionState !== 'connected' || channel.readyState !== 'open') && Date.now() < connectedBy) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (peer.connectionState !== 'connected' || channel.readyState !== 'open') throw new Error('Read Aloud peer did not connect');
        const speakResponse = await fetch('/api/voice/read-aloud', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'speak', handle: started.handle, text: 'Cortex Read Aloud smoke test.' }),
        });
        if (!speakResponse.ok) throw new Error((await speakResponse.json()).error || 'Read Aloud speak failed');
        if (speakResponse.headers.get('x-cortex-feature-incident') !== incidentId) throw new Error('Read Aloud speak changed diagnostic incident');
        let bytesReceived = 0;
        const audioBy = Date.now() + 15000;
        while (bytesReceived < 2048 && Date.now() < audioBy) {
          for (const report of (await peer.getStats()).values()) {
            if (report.type === 'inbound-rtp' && report.kind === 'audio') bytesReceived = Number(report.bytesReceived || 0);
          }
          if (bytesReceived < 2048) await new Promise((resolve) => setTimeout(resolve, 100));
        }
        await fetch('/api/voice/read-aloud', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'stop', handle: started.handle, outcome: 'complete' }),
        });
        channel.close(); peer.close(); oscillator.stop();
        for (const track of destination.stream.getTracks()) track.stop();
        await inputContext.close();
        return { connected: true, remoteTrack, responseDone, bytesReceived, incident: true, eventTypes: [...eventTypes] };
      })()`);
      if (!result.remoteTrack || !(result.bytesReceived >= 2048)) throw new Error(`No Codex speech audio received: ${JSON.stringify(result)}`);
      console.log(`Read Aloud Electron live verification passed: ${JSON.stringify(result)}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    } finally {
      window.destroy();
      app.quit();
    }
  });

  app.once('quit', () => {
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  });
}
