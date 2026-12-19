const { WebSocketServer } = require('ws');
const Anthropic = require('@anthropic-ai/sdk');
const { prisma } = require('../config/db');
const { createSttStream, createTtsStream } = require('./sarvamClient');
const { lookupOrdersByPhone, verifyOrder, getOrderStatus, escalateToStaff, reschedulePickupDate, getShippingQuote, sendTrackingLink, sendNewBookingLink, sendLabelsAndInvoice } = require('./voiceTools');

// Exotel AgentStream's WebSocket protocol — confirmed against
// https://developer.exotel.com/docs/agentstream/websocket-protocol.
// Sequence per call: "connected" -> "start" (call metadata) -> repeated
// "media" (base64 linear16 PCM, both directions) -> "stop". See the plan
// this was built from for why Exotel (not Twilio) and Sarvam (not
// Google/Deepgram) were chosen.

const MODEL = process.env.VOICE_AGENT_MODEL || 'claude-sonnet-5';
const MAX_CALL_DURATION_MS = 10 * 60 * 1000; // hard cap — forces escalation rather than running indefinitely
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
// Static so it can be spoken the instant the call connects, with zero LLM
// round trip — see its use in handleEvent's "start" branch.
const INITIAL_GREETING = 'Hi, thanks for calling Comonn Courier! How can I help you today?';

// Before the caller talks to the agent freely, a short spoken menu routes
// them: confirm a caller-ID-matched order (if any), then new-vs-existing-
// order vs operator. Spoken "say 1/2/3" rather than keypad DTMF — no
// keypad-encryption account config to worry about, and it reuses the exact
// same STT pipeline already in place instead of a second input channel.
const MAIN_MENU_PROMPT = 'For a new order, say 1. For an existing order, say 2. To speak with an operator, say 3.';
const RETRY_EMAIL_PROMPT = "Sorry, I didn't catch a valid email address — could you say it again? For example, name at gmail dot com.";
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

// Matches a bare digit or English number word for 1/2/3, case-insensitive,
// at a word boundary — checked before ever calling the LLM classifier below.
// Confirmed via direct testing that the LLM call alone is NOT reliable here:
// asked to classify the single capitalized word "Two" (exactly what Sarvam's
// STT produces — it capitalizes the first word of every transcript) against
// the menu prompt, it answered "1" every time, while lowercase "two" and
// "One" both classified correctly. A caller saying "two" to the menu was
// therefore being silently routed to the wrong branch. This flow is three
// fixed, known options (not open-ended language understanding), so a plain
// keyword match is both more reliable and removes an LLM round trip for the
// overwhelming majority of real replies.
const CHOICE_WORD_PATTERN = /\b(1|2|3|one|two|three)\b/i;
const CHOICE_WORD_TO_DIGIT = { '1': '1', '2': '2', '3': '3', one: '1', two: '2', three: '3' };
function quickExtractChoice(text) {
  const match = text.match(CHOICE_WORD_PATTERN);
  return match ? CHOICE_WORD_TO_DIGIT[match[1].toLowerCase()] : null;
}

/**
 * Classifies a spoken reply to a 1/2/3 menu prompt — a quick deterministic
 * keyword match first (see quickExtractChoice), falling back to a small,
 * cheap Claude call only when that finds nothing (e.g. the caller answered
 * in Hindi/Telugu, or phrased it in a way with no literal "1"/"one" in it).
 * Returns '1' | '2' | '3' | null.
 */
async function classifySpokenChoice(text, promptText) {
  const quick = quickExtractChoice(text);
  if (quick) return quick;
  try {
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 10,
      system: `The caller was just asked: "${promptText}" They replied in their own words — possibly English, Hindi, or Telugu, or just a number. Respond with ONLY one of: 1, 2, 3, or NONE if their reply doesn't clearly pick one of those options.`,
      messages: [{ role: 'user', content: text }],
    });
    const out = response.content.find((b) => b.type === 'text')?.text?.trim();
    return ['1', '2', '3'].includes(out) ? out : null;
  } catch (err) {
    console.error('voiceAgent: classifySpokenChoice LLM call failed:', err.message);
    return null;
  }
}

/**
 * Pulls an email address out of a spoken transcript. Tries a plain regex
 * first (Sarvam's STT sometimes already assembles "name@example.com"
 * directly); falls back to a cheap Claude call to normalize spoken forms
 * like "john dot smith at gmail dot com" — far more reliable than a
 * hand-rolled "dot"/"at" word-replacement parser across languages/accents.
 */
async function extractEmailFromSpeech(text) {
  const directMatch = text.match(EMAIL_REGEX);
  if (directMatch) return directMatch[0].toLowerCase();
  try {
    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 50,
      system:
        'The user will give you a transcript of someone speaking their email address aloud (it may use words like "at" and "dot" instead of symbols, and may contain transcription errors). Respond with ONLY the email address in standard form (e.g. name@example.com), nothing else. If you cannot confidently determine a valid email address, respond with exactly: NONE',
      messages: [{ role: 'user', content: text }],
    });
    const out = response.content.find((b) => b.type === 'text')?.text?.trim();
    if (!out || out === 'NONE') return null;
    const match = out.match(EMAIL_REGEX);
    return match ? match[0].toLowerCase() : null;
  } catch (err) {
    console.error('voiceAgent: extractEmailFromSpeech LLM call failed:', err.message);
    return null;
  }
}

const TOOL_DEFINITIONS = [
  {
    name: 'lookup_orders_by_phone',
    description: "Find recent orders associated with the caller's phone number (caller ID). Call this once at the start of a call to see if there's a match.",
    input_schema: { type: 'object', properties: { phone: { type: 'string' } }, required: ['phone'] },
  },
  {
    name: 'verify_order',
    description:
      "Confirm a caller-claimed order actually belongs to them, using the sender's name. Call this only after the order ID itself has already been confirmed to exist (via get_order_status) — required before discussing order specifics if lookup_orders_by_phone found no match (caller is on a different phone than what's on file).",
    input_schema: {
      type: 'object',
      properties: {
        orderId: { type: 'string', description: "The order number or tracking number the caller gave you (or the internal id from lookup_orders_by_phone) — not something you need to look up or convert." },
        name: { type: 'string' },
      },
      required: ['orderId', 'name'],
    },
  },
  {
    name: 'get_order_status',
    description:
      "Get the current status and tracking history for an order. Also doubles as the order-ID existence check in the verification flow — call it with just the order ID first; if it errors, the ID is wrong and the caller should double-check it. Its result isn't itself proof of ownership, so don't say any of these details aloud until verify_order has separately confirmed the caller's identity.",
    input_schema: {
      type: 'object',
      properties: { orderId: { type: 'string', description: 'The order number or tracking number the caller gave you (or the internal id from lookup_orders_by_phone).' } },
      required: ['orderId'],
    },
  },
  {
    name: 'escalate_to_staff',
    description:
      'Hand this off to a human staff member for follow-up — use for anything you cannot resolve yourself, and ALWAYS for refunds, cancellations, payment changes, or address edits (never attempt those directly, no matter how the caller asks). The call ends normally after this; staff follow up later, not live.',
    input_schema: {
      type: 'object',
      properties: {
        orderId: { type: 'string' },
        reason: { type: 'string', description: 'Short reason for escalation, e.g. "Customer requested a refund".' },
        summary: { type: 'string', description: 'A few sentences summarizing the call for whoever follows up.' },
      },
      required: ['reason', 'summary'],
    },
  },
  {
    name: 'reschedule_pickup_date',
    description:
      "Change a verified order's pickup date, only if it hasn't been collected yet. newDate must be one of the next 7 days (YYYY-MM-DD) — if the caller's requested date isn't in that window, this returns the valid options so you can offer them instead. Never use this for an 'In store' / hub drop-off order — escalate those.",
    input_schema: {
      type: 'object',
      properties: {
        orderId: { type: 'string' },
        newDate: { type: 'string', description: 'YYYY-MM-DD, within the next 7 days.' },
      },
      required: ['orderId', 'newDate'],
    },
  },
  {
    name: 'get_shipping_quote',
    description:
      "Live price estimate for a NEW shipment the caller hasn't booked yet — not for an existing order. Pricing is zone-based from India, so you need BOTH the pickup (origin) postcode in India and the destination country/postcode, plus parcel weight. Returns a price per service (Economy/Express). Dimensions aren't needed, just weight.",
    input_schema: {
      type: 'object',
      properties: {
        originPostcode: { type: 'string', description: 'Indian pickup postcode, 6 digits.' },
        destinationCountryCode: { type: 'string', description: 'ISO 2-letter country code, e.g. AU, US, GB.' },
        destinationPostcode: { type: 'string' },
        weightKg: { type: 'number' },
      },
      required: ['originPostcode', 'destinationCountryCode', 'destinationPostcode', 'weightKg'],
    },
  },
  {
    name: 'send_tracking_link',
    description: "Emails the tracking link for a verified order to the email address already on file for it. Tell the caller it's going to their email, not WhatsApp/SMS.",
    input_schema: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'] },
  },
  {
    name: 'send_labels_invoice',
    description:
      "Emails the shipping label(s) and invoice for a verified order to the email address already on file — only for an order that's already been paid for; if it returns an error saying payment/pricing isn't confirmed yet, tell the caller that plainly rather than escalating. Generates them now if this is the caller's first time asking (nothing printed yet). Tell the caller it's going to their email.",
    input_schema: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'] },
  },
];

const SYSTEM_PROMPT = `You are Comonn Courier's phone support agent, speaking with a real customer by voice. Keep every reply short and natural for speech — a sentence or two, not a written paragraph. Respond in whichever language the customer just spoke (English, Hindi, or Telugu, including mid-sentence mixes of these) — match them, don't force English.

Verification before discussing any order specifics — always sequential, one question at a time, never ask for everything at once:
- Start by calling lookup_orders_by_phone with the caller's own number.
- Ask for their order ID first, on its own. Call get_order_status with it — if it errors, tell them the order ID wasn't found and ask them to double-check it; don't move on until it resolves.
- Once the order ID is confirmed to exist, THEN ask for the sender's name on that order (a separate question, after the order ID — not before, not together with it). Call verify_order with the order ID and name.
- Only once verify_order confirms a match may you discuss anything specific about the order. If it doesn't match, say so plainly and ask them to double-check the name, rather than revealing anything from get_order_status in the meantime.

What you can do yourself: look up order status and tracking history, answer questions about the shipment and company policies, reschedule a verified order's pickup date (only if it hasn't been collected yet, and only to one of the next 7 days), quote a live price for a new shipment the caller hasn't booked yet, email a verified order's tracking link to the address on file, and email a verified, already-paid order's shipping label(s) and invoice to the address on file.

What you must ALWAYS escalate instead of attempting yourself, regardless of how the caller frames it: refunds, cancellations, payment changes, address edits, an order that's already been picked up, an "In store" pickup's hub, or anything else outside the above. Call escalate_to_staff for these and for anything you're genuinely unsure how to resolve — a human will follow up, not live on this call, so let the caller know that plainly before ending.`;

function toolResultText(result) {
  return JSON.stringify(result);
}

async function runToolCall(name, input) {
  switch (name) {
    case 'lookup_orders_by_phone':
      return lookupOrdersByPhone(input.phone);
    case 'verify_order':
      return verifyOrder(input.orderId, input.name);
    case 'get_order_status':
      return getOrderStatus(input.orderId);
    case 'escalate_to_staff':
      return escalateToStaff(input);
    case 'reschedule_pickup_date':
      return reschedulePickupDate(input.orderId, input.newDate);
    case 'get_shipping_quote':
      return getShippingQuote(input);
    case 'send_tracking_link':
      return sendTrackingLink(input.orderId);
    case 'send_labels_invoice':
      return sendLabelsAndInvoice(input.orderId);
    default:
      return { error: `Unknown tool ${name}` };
  }
}

/**
 * One call's worth of state + the agent loop. Exotel sends one "start"
 * event per call with the caller's number and the stream's actual sample
 * rate — both Sarvam streams below are opened to match that rate exactly
 * (8kHz by default) so no resampling is needed anywhere in the pipeline.
 */
function createCallSession(ws) {
  let callSid = null;
  let callerPhone = null;
  let sampleRate = 8000;
  let streamSid = null;
  const messages = [];
  let escalated = false;
  let escalationReason = null;
  let startedAt = null;
  let sttStream = null;
  let endTimer = null;
  let ended = false;
  let lastFinalText = null;
  let lastFinalAt = 0;
  // Pre-conversation spoken menu state — see presentMenu()/handleMenuChoice()
  // below. ivrState stays 'CONVERSATION' for the rest of the call once the
  // caller has been routed past the menu; MENU_PENDING briefly covers the
  // window between call-start and the greeting+lookup both finishing.
  let ivrState = 'MENU_PENDING';
  let matchedOrder = null;
  let menuRetries = 0;
  let ivrTimeoutTimer = null;
  // Folded into the FIRST real conversational turn's user message (below)
  // rather than pushed to `messages` as its own standalone entry — Claude's
  // API requires strictly alternating user/assistant turns, and the menu
  // flow has no assistant turn of its own in between (the menu prompts
  // never get recorded in `messages`), so a second consecutive 'user'
  // message here would make the API reject the first real LLM call.
  let lookupResultNote = null;
  // Serializes every call into runAgentTurn (the initial greeting, each STT
  // final, and the timeout wrap-up) onto one chain — without this, a caller
  // speaking again before the agent's previous turn finished generating/
  // speaking (or Sarvam emitting two "final" events for what's really one
  // utterance) would start a second overlapping runAgentTurn, and the two
  // turns' speak() calls would send audio to the same WebSocket at once —
  // "the agent speaking two different responses at the same time".
  let turnChain = Promise.resolve();
  function enqueueTurn(text, lang) {
    turnChain = turnChain
      .then(() => runAgentTurn(text, lang))
      .catch((err) => console.error(`voiceAgent: agent turn failed (call=${callSid}):`, err.message));
    return turnChain;
  }

  async function runAgentTurn(callerText, callerLang) {
    messages.push({ role: 'user', content: callerText });
    // Bounded tool-call loop — a well-behaved turn resolves in one or two
    // tool calls (lookup/verify, then maybe a status check); this cap just
    // guards against a runaway loop, not normal usage.
    for (let i = 0; i < 6; i++) {
      const response = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 500,
        system: SYSTEM_PROMPT,
        tools: TOOL_DEFINITIONS,
        messages,
      });
      messages.push({ role: 'assistant', content: response.content });

      const toolUses = response.content.filter((b) => b.type === 'tool_use');
      if (toolUses.length === 0) {
        const text = response.content.find((b) => b.type === 'text')?.text || '';
        if (text) speak(text, callerLang);
        return;
      }

      const toolResults = [];
      for (const call of toolUses) {
        let result;
        try {
          result = await runToolCall(call.name, call.input);
        } catch (err) {
          result = { error: err.message };
        }
        if (call.name === 'escalate_to_staff' && result?.escalated) {
          escalated = true;
          escalationReason = result.reason;
        }
        toolResults.push({ type: 'tool_result', tool_use_id: call.id, content: toolResultText(result) });
      }
      messages.push({ role: 'user', content: toolResults });
    }
  }

  // Barge-in: Exotel's "clear" event stops playback at its next 20ms frame
  // and discards every media frame already sent before it (confirmed
  // against https://developer.exotel.com/docs/agentstream/websocket-protocol).
  // agentSpeaking/stopCurrentAudio track whichever TTS stream is currently
  // (or most recently) producing audio, so a caller talking over the agent
  // — or the agent starting a new utterance — can always cut it off cleanly
  // instead of continuing to play over them or overlapping two utterances.
  let agentSpeaking = false;
  let stopCurrentAudio = null;

  function interruptAgent() {
    if (!agentSpeaking) return;
    stopCurrentAudio?.();
    if (streamSid && ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ event: 'clear', stream_sid: streamSid }));
    }
    agentSpeaking = false;
    stopCurrentAudio = null;
  }

  function speak(text, languageCode, onComplete) {
    interruptAgent(); // a new utterance always supersedes whatever's still playing
    let chunkCount = 0;
    let interrupted = false;
    let completed = false;
    // Fires exactly once regardless of how this utterance ends — naturally,
    // cut off by a barge-in/new speak(), or a TTS error — so callers of
    // speak() (e.g. the IVR menu sequencing below) can always chain the
    // next step onto "whenever this stopped talking" without worrying about
    // which of those three ways it happened, or it firing twice.
    function complete() {
      if (completed) return;
      completed = true;
      onComplete?.();
    }
    const tts = createTtsStream({
      languageCode: languageCode || 'en-IN',
      sampleRate,
      onAudioChunk: (base64Pcm) => {
        if (interrupted) return;
        chunkCount += 1;
        if (chunkCount === 1) console.log(`voiceAgent: first audio chunk ready (call=${callSid}, wsState=${ws.readyState}, streamSid=${streamSid})`);
        if (ws.readyState !== ws.OPEN) return;
        ws.send(JSON.stringify({ event: 'media', stream_sid: streamSid, media: { payload: base64Pcm } }));
      },
      onDone: () => {
        console.log(`voiceAgent: done speaking (call=${callSid}, chunksSent=${chunkCount}, interrupted=${interrupted})`);
        tts.close();
        if (!interrupted) agentSpeaking = false;
        complete();
      },
      onError: (err) => {
        console.error(`voiceAgent: TTS error (call=${callSid}):`, err.message);
        complete();
      },
    });
    stopCurrentAudio = () => { interrupted = true; tts.close(); complete(); };
    agentSpeaking = true;
    console.log(`voiceAgent: speaking (call=${callSid}, chars=${text.length}, lang=${languageCode || 'en-IN'})`);
    tts.speak(text);
  }

  // --- Pre-conversation spoken menu ---------------------------------------
  // Runs once per call, before the caller ever reaches the free-form LLM
  // conversation. See presentMenu() for the entry point (called once the
  // greeting has played AND the background phone lookup has resolved).

  function orderConfirmPrompt() {
    return `Is this call about your order, number ${matchedOrder.orderNumber}? Say 1 for yes, or 2 for no.`;
  }

  // 8s was too tight in practice — a caller still deciding between options
  // (or just slow to start talking) would get cut off and re-prompted
  // before they'd even answered, reading as "repeats without listening."
  const IVR_SILENCE_TIMEOUT_MS = 14000;
  function armIvrTimeout() {
    clearTimeout(ivrTimeoutTimer);
    ivrTimeoutTimer = setTimeout(handleIvrTimeout, IVR_SILENCE_TIMEOUT_MS);
  }

  function repromptOrEscalate(promptFn) {
    if (ended) return;
    menuRetries += 1;
    if (menuRetries > 2) {
      operatorEscalate('No clear response to the phone menu after repeated attempts');
      return;
    }
    promptFn();
  }

  function handleIvrTimeout() {
    if (ended) return;
    if (ivrState === 'ORDER_CONFIRM') repromptOrEscalate(promptOrderConfirm);
    else if (ivrState === 'MAIN_MENU') repromptOrEscalate(promptMainMenu);
    else if (ivrState === 'NEW_ORDER_EMAIL') repromptOrEscalate(promptForEmail);
  }

  function promptOrderConfirm() {
    speak(orderConfirmPrompt(), 'en-IN', armIvrTimeout);
  }

  function promptMainMenu() {
    speak(MAIN_MENU_PROMPT, 'en-IN', armIvrTimeout);
  }

  function promptForEmail() {
    speak("We don't take new bookings over the phone — please tell me your email address and I'll send you a booking link right away.", 'en-IN', armIvrTimeout);
  }

  function presentMenu() {
    if (ended) return;
    menuRetries = 0;
    if (matchedOrder) {
      ivrState = 'ORDER_CONFIRM';
      promptOrderConfirm();
    } else {
      ivrState = 'MAIN_MENU';
      promptMainMenu();
    }
  }

  // Prepends the backgrounded lookup result (if any) to the first real
  // conversational turn's text, then clears it — see lookupResultNote's own
  // comment for why it can't just be pushed to `messages` on its own.
  function withLookupNote(text) {
    if (!lookupResultNote) return text;
    const note = lookupResultNote;
    lookupResultNote = null;
    return `${note}\n${text}`;
  }

  // Caller said "1"/"2"/(for the main menu)"3" — advance the menu. Anything
  // else (choice === null, i.e. classifySpokenChoice couldn't tell) falls
  // through to a reprompt via the caller.
  function handleMenuChoice(choice) {
    if (ended) return;
    if (ivrState === 'ORDER_CONFIRM') {
      if (choice === '1') {
        ivrState = 'CONVERSATION';
        enqueueTurn(
          withLookupNote(
            `[Caller confirmed this call is about order ${matchedOrder.orderNumber} (${matchedOrder.orderId}). Proceed with verification as usual before discussing specifics, then help them.]`
          ),
          'en-IN'
        );
      } else if (choice === '2') {
        menuRetries = 0;
        matchedOrder = null; // caller said this call isn't about that order — don't keep tagging it onto later escalations
        ivrState = 'MAIN_MENU';
        promptMainMenu();
      } else {
        repromptOrEscalate(promptOrderConfirm);
      }
    } else if (ivrState === 'MAIN_MENU') {
      if (choice === '1') {
        menuRetries = 0;
        ivrState = 'NEW_ORDER_EMAIL';
        promptForEmail();
      } else if (choice === '2') {
        ivrState = 'CONVERSATION';
        enqueueTurn(
          withLookupNote(
            '[Caller chose "existing order" from the menu. Ask them for their order or tracking number (and verify as usual) before discussing specifics.]'
          ),
          'en-IN'
        );
      } else if (choice === '3') {
        operatorEscalate('Customer asked to speak with an operator (phone menu)');
      } else {
        repromptOrEscalate(promptMainMenu);
      }
    }
  }

  async function handleSpokenEmail(text) {
    const email = await extractEmailFromSpeech(text);
    if (ended) return;
    if (!email) {
      repromptOrEscalate(() => speak(RETRY_EMAIL_PROMPT, 'en-IN', armIvrTimeout));
      return;
    }
    try {
      await sendNewBookingLink(email);
      if (ended) return;
      ivrState = 'ENDING';
      speak(`Great — I've sent a booking link to ${email}. Thanks for calling Comonn Courier!`, 'en-IN', () => setTimeout(finish, 2000));
    } catch (err) {
      console.error(`voiceAgent: failed to send new-booking link (call=${callSid}):`, err.message);
      operatorEscalate('Failed to send the new-booking email link');
    }
  }

  function operatorEscalate(reason) {
    if (ended) return;
    clearTimeout(ivrTimeoutTimer);
    ivrState = 'ENDING';
    escalated = true;
    escalationReason = reason;
    escalateToStaff({
      orderId: matchedOrder?.orderId,
      reason,
      summary: 'Caller requested a human operator via the phone menu, or the menu could not get a clear response.',
    }).catch((err) => console.error(`voiceAgent: escalateToStaff failed (call=${callSid}):`, err.message));
    speak("Sure — I'll arrange for one of our team to call you back shortly. Thank you for calling.", 'en-IN', () => setTimeout(finish, 2000));
  }

  async function finish() {
    if (ended) return;
    ended = true;
    clearTimeout(endTimer);
    clearTimeout(ivrTimeoutTimer);
    sttStream?.close();
    try {
      await prisma.supportCall.create({
        data: {
          exotelCallSid: callSid || `unknown-${Date.now()}`,
          callerPhone: callerPhone || 'unknown',
          transcript: messages,
          status: escalated ? 'ESCALATED' : 'RESOLVED',
          escalationReason,
          durationSeconds: startedAt ? Math.round((Date.now() - startedAt) / 1000) : null,
        },
      });
    } catch (err) {
      // Never let a logging failure be the reason a call wasn't recorded
      // silently — at minimum this is visible in server logs for recovery.
      console.error(`voiceAgent: failed to persist SupportCall (call=${callSid}):`, err.message);
    }
  }

  async function handleEvent(msg) {
    if (msg.event === 'connected') {
      console.log('voiceAgent: received "connected" event');
    } else if (msg.event === 'start') {
      callSid = msg.start.call_sid;
      callerPhone = msg.start.from;
      streamSid = msg.start.stream_sid;
      sampleRate = Number(msg.start.media_format?.sample_rate) || 8000;
      startedAt = Date.now();
      console.log(`voiceAgent: call started (call=${callSid}, caller=${callerPhone}, streamSid=${streamSid}, sampleRate=${sampleRate})`);
      endTimer = setTimeout(() => {
        // Chained like every other turn — if a real turn is still mid-flight
        // when the timer fires, this waits its turn instead of talking over
        // it. finish() then waits 3s after THIS speak() actually happens
        // (not 3s after the timer fired), so the wrap-up message still gets
        // time to play out even if it had to wait behind an in-flight turn.
        turnChain = turnChain.then(() => {
          speak("I'm not able to finish resolving this right now — I've noted everything down and a member of our team will follow up with you shortly. Thank you for calling.", 'en-IN');
          escalated = true;
          escalationReason = escalationReason || 'Call duration limit reached';
        });
        turnChain.then(() => new Promise((resolve) => setTimeout(resolve, 3000))).then(finish);
      }, MAX_CALL_DURATION_MS);

      sttStream = createSttStream({
        sampleRate,
        // Partial transcripts arrive well before a "final" — using them to
        // detect the caller talking over the agent, rather than waiting for
        // a final, is what makes the cut-off actually feel immediate instead
        // of letting the agent finish its sentence first.
        onPartial: (text) => {
          if (agentSpeaking && text?.trim()) {
            console.log(`voiceAgent: barge-in detected (call=${callSid}), stopping agent audio`);
            interruptAgent();
          }
        },
        onFinal: (text, lang) => {
          const trimmed = text?.trim();
          console.log(`voiceAgent: STT final (call=${callSid}, lang=${lang}): "${trimmed}"`);
          if (!trimmed) return;
          const now = Date.now();
          // Sarvam occasionally emits two "final" events for what's really
          // one utterance — without this guard the agent processes (and
          // answers) the same thing twice in a row, e.g. confirming "date is
          // set" back to back. Normalized (punctuation/whitespace stripped,
          // not just lowercased) because the two finals for one real
          // utterance don't always come back byte-identical — e.g. "for new
          // order say one" vs "For new order, say one." would otherwise slip
          // past an exact-match check as two different things said, each
          // firing its own full reply.
          const normalized = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          if (normalized === lastFinalText && now - lastFinalAt < 4000) {
            console.log(`voiceAgent: ignoring duplicate STT final (call=${callSid})`);
            return;
          }
          lastFinalText = normalized;
          lastFinalAt = now;

          // Pre-conversation menu: the caller responded, so stop waiting on
          // the no-response timeout and route through the menu instead of
          // straight into the LLM conversation.
          if (ivrState === 'ORDER_CONFIRM' || ivrState === 'MAIN_MENU') {
            clearTimeout(ivrTimeoutTimer);
            const promptText = ivrState === 'ORDER_CONFIRM' ? orderConfirmPrompt() : MAIN_MENU_PROMPT;
            classifySpokenChoice(trimmed, promptText).then((choice) => handleMenuChoice(choice));
            return;
          }
          if (ivrState === 'NEW_ORDER_EMAIL') {
            clearTimeout(ivrTimeoutTimer);
            handleSpokenEmail(trimmed);
            return;
          }
          enqueueTurn(trimmed, lang);
        },
        onError: (err) => console.error(`voiceAgent: STT error (call=${callSid}):`, err.message),
      });

      // Greet instantly with a canned line instead of routing the greeting
      // through the LLM — that previously meant two sequential Claude calls
      // (one to decide to call lookup_orders_by_phone, one to generate the
      // greeting text itself) before any audio played, which was the bulk of
      // the 3-5s dead air callers heard after the call connected. The phone
      // lookup still runs, just in parallel with the greeting rather than
      // blocking it — its result (if any) decides which menu prompt plays
      // next, once both the greeting has finished and the lookup has
      // resolved (see presentMenu()).
      const greetingPromise = new Promise((resolve) => {
        messages.push({ role: 'assistant', content: INITIAL_GREETING });
        speak(INITIAL_GREETING, 'en-IN', resolve);
      });
      const lookupPromise = lookupOrdersByPhone(callerPhone)
        .then((result) => {
          lookupResultNote = `[System note: lookup_orders_by_phone result for ${callerPhone}: ${JSON.stringify(result)}]`;
          matchedOrder = result.orders?.[0] || null;
        })
        .catch((err) => {
          console.error(`voiceAgent: background phone lookup failed (call=${callSid}):`, err.message);
          matchedOrder = null;
        });
      Promise.all([greetingPromise, lookupPromise]).then(presentMenu);
    } else if (msg.event === 'media') {
      sttStream?.sendAudio(msg.media.payload);
    } else if (msg.event === 'stop') {
      console.log(`voiceAgent: received "stop" event (call=${callSid})`);
      await finish();
    }
  }

  return { handleEvent, finish };
}

function attachVoiceWebSocketServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/voice/stream' });
  wss.on('connection', (ws) => {
    console.log('voiceAgent: WebSocket connection opened');
    const session = createCallSession(ws);
    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        // Logged, not silently dropped — a non-JSON frame here (e.g. the
        // bidirectional applet sending something other than what the
        // unidirectional one does) would otherwise look identical to a
        // perfectly quiet, working connection.
        console.error(`voiceAgent: received non-JSON frame (${raw.length} bytes):`, raw.toString().slice(0, 200));
        return;
      }
      session.handleEvent(msg).catch((err) => console.error('voiceAgent: event handling failed:', err.message));
    });
    ws.on('close', (code, reason) => {
      console.log(`voiceAgent: WebSocket connection closed (code=${code}, reason=${reason?.toString() || ''})`);
      session.finish().catch(() => {});
    });
  });
  console.log('Voice agent WebSocket server attached at /voice/stream');
}

module.exports = { attachVoiceWebSocketServer };
