const WebSocket = require('ws');

// Thin wrappers around Sarvam AI's streaming speech-to-text and
// text-to-speech WebSocket APIs — kept isolated from Exotel's own
// WebSocket protocol (voiceAgent.js) so either side can be swapped later
// (e.g. a different speech vendor, or a different telephony provider)
// without touching the other. Protocol details confirmed directly against
// Sarvam's docs as of this writing:
//   STT: https://docs.sarvam.ai/api-reference/speech-to-text/transcribe/realtime/ws
//   TTS: https://docs.sarvam.ai/api-reference/text-to-speech/stream

const SARVAM_API_KEY = process.env.SARVAM_API_KEY;

/**
 * Opens a realtime STT session. sampleRate/encoding are set to match
 * Exotel's own stream (16-bit linear PCM, 8kHz by default) so no resampling
 * is needed between the two — Sarvam's streaming endpoint accepts 8000Hz
 * directly. language_code "auto" lets Sarvam detect English/Hindi/Telugu
 * (and code-switching) per utterance rather than us pre-selecting one.
 *
 * @param {{ sampleRate?: number, onPartial?: (text:string, lang:string)=>void, onFinal: (text:string, lang:string)=>void, onError?: (err:Error)=>void }} opts
 * @returns {{ sendAudio: (base64Pcm: string) => void, close: () => void }}
 */
function createSttStream({ sampleRate = 8000, onPartial, onFinal, onError }) {
  const url = `wss://api.sarvam.ai/speech-to-text-realtime/ws?language_code=auto&model=saaras:v3-realtime&sample_rate=${sampleRate}&encoding=linear16&stream_type=fast`;
  const ws = new WebSocket(url, { headers: { 'API-SUBSCRIPTION-KEY': SARVAM_API_KEY } });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.event === 'transcript.partial') {
      onPartial?.(msg.text, msg.language);
    } else if (msg.event === 'transcript.final') {
      onFinal(msg.text, msg.language);
    } else if (msg.event === 'error') {
      onError?.(new Error(`Sarvam STT error: ${msg.message}`));
    }
  });
  ws.on('error', (err) => onError?.(err));

  return {
    // Audio must already be base64-encoded linear16 PCM — voiceAgent.js
    // passes Exotel's own media payload straight through unchanged.
    sendAudio(base64Pcm) {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ event: 'audio_input', audio: base64Pcm }));
    },
    close() {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: 'end' }));
      ws.close();
    },
  };
}

/**
 * Opens a realtime TTS session for a single agent turn. sampleRate/codec
 * match Exotel's expected playback format directly (linear16 @ 8kHz) —
 * again, no resampling needed. One stream is opened per agent utterance
 * rather than kept alive for the whole call, since each turn's language
 * can differ (English one sentence, Telugu the next).
 *
 * @param {{ languageCode: string, sampleRate?: number, onAudioChunk: (base64Pcm: string) => void, onDone?: () => void, onError?: (err:Error)=>void }} opts
 * @returns {{ speak: (text: string) => void, close: () => void }}
 */
function createTtsStream({ languageCode, sampleRate = 8000, onAudioChunk, onDone, onError }) {
  const ws = new WebSocket('wss://api.sarvam.ai/text-to-speech/ws?model=bulbul:v3&send_completion_event=true', {
    headers: { 'API-SUBSCRIPTION-KEY': SARVAM_API_KEY },
  });

  // speak() is called synchronously right after this returns (see
  // voiceAgent.js), but the WS handshake is async — without this buffer,
  // calling speak() before 'open' fires silently no-ops (ws.readyState is
  // still CONNECTING), dropping the utterance with no error, no audio, and
  // no done event. Queuing here and flushing once connected fixes that.
  let open = false;
  let pendingText = null;

  function sendText(text) {
    ws.send(JSON.stringify({ type: 'text', data: { text } }));
    ws.send(JSON.stringify({ type: 'flush' }));
  }

  ws.on('open', () => {
    ws.send(
      JSON.stringify({
        type: 'config',
        data: {
          language_code: languageCode,
          speaker: 'shubh',
          speech_sample_rate: String(sampleRate),
          output_audio_codec: 'linear16',
        },
      })
    );
    open = true;
    if (pendingText !== null) {
      const text = pendingText;
      pendingText = null;
      sendText(text);
    }
  });
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type === 'audio') {
      onAudioChunk(msg.data.audio);
    } else if (msg.type === 'event' && msg.data?.event_type === 'final') {
      onDone?.();
    }
  });
  ws.on('error', (err) => onError?.(err));

  return {
    speak(text) {
      if (open && ws.readyState === WebSocket.OPEN) {
        sendText(text);
      } else {
        pendingText = text;
      }
    },
    close() {
      ws.close();
    },
  };
}

module.exports = { createSttStream, createTtsStream };
