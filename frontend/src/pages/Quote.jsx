import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useBooking } from '../api/BookingContext';
import { useAuth } from '../api/AuthContext';
import Stepper from '../components/Stepper';
import LoadingLogo from '../components/LoadingLogo';
import FlagCountrySelect from '../components/FlagCountrySelect';
import BackToTop from '../components/BackToTop';
import SavedBookingsList from '../components/SavedBookingsList';
import { quoteInputFromOrder, selectedQuoteFromOrder } from '../utils/orderToQuote';
import { getPostcodeRule, sanitizePostcode, getDestinationFieldLabel, isReadyForSuggestions, getPostcodeMinLength, isPostcodeIncomplete } from '../utils/postcodeRules';
import { formatPostcodeSuggestion } from '../utils/addressDisplay';
import { STANDARD_DIVISOR, maxDimsHint, volumetricWeightNote } from '../utils/volumetricWeight';
import { estimatedDeliveryRange } from '../utils/businessDays';
import { WEIGHT_RANGE_PRESET, CUSTOMER_WEIGHT_OPTIONS, STAFF_WEIGHT_OPTIONS, resolveWeightPreset } from '../utils/weightOptions';

function emptyItem() {
  return { itemType: 'Box', weightPreset: '', lengthCm: '', widthCm: '', heightCm: '', quantity: 1, showDims: false };
}

// A "Continue booking" link from an emailed quote lands here with
// ?resume=<base64url JSON> — decodes to the same shape as quoteInput, so a
// fresh page load (no BookingContext state yet) still opens pre-filled and
// auto-fetches services immediately.
function parseResumeParam() {
  try {
    const raw = new URLSearchParams(window.location.search).get('resume');
    if (!raw) return null;
    let base64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) base64 += '=';
    return JSON.parse(atob(base64));
  } catch {
    return null;
  }
}

// Rebuilds the item-row form state from a saved quoteInput so navigating
// back from Details/Payment doesn't lose what was already entered.
// isCorrectingExistingOrder matters only for an item still flagged
// weightUnconfirmed: anyone re-visiting their own in-progress booking
// (customer, or staff just using the page themselves) gets their "1-5 kg"
// selection restored as-is, but staff opening a real existing order via
// "Edit order" get the dropdown left blank (forcing an explicit re-pick
// from the full 1-25 list) rather than silently re-showing the estimate.
function hydrateItems(quoteInput, isCorrectingExistingOrder) {
  if (!quoteInput?.items?.length) return [emptyItem()];
  if (quoteInput.pricingPending) {
    return quoteInput.items.map((it) => ({
      itemType: it.itemType,
      weightPreset: 'NOT_SURE',
      lengthCm: '',
      widthCm: '',
      heightCm: '',
      quantity: it.quantity,
      showDims: false,
    }));
  }
  return quoteInput.items.map((it) => ({
    itemType: it.itemType,
    weightPreset: it.weightUnconfirmed
      ? (isCorrectingExistingOrder ? '' : WEIGHT_RANGE_PRESET)
      : `${it.actualWeightKg} kg`,
    lengthCm: it.lengthCm ? String(it.lengthCm) : '',
    widthCm: it.widthCm ? String(it.widthCm) : '',
    heightCm: it.heightCm ? String(it.heightCm) : '',
    quantity: it.quantity,
    // Keep the dimensions box expanded if it was already open (i.e.
    // dimensions were actually entered) — collapsing it on a back-navigation
    // would hide the volumetric-weight notice even though the data is
    // still there.
    showDims: Boolean(it.lengthCm && it.widthCm && it.heightCm),
  }));
}

export default function Quote() {
  const { user } = useAuth();
  const isStaffUser = ['ADMIN', 'STAFF', 'ACCOUNTS'].includes(user?.role);
  const { quoteInput: contextQuoteInput, selectedQuote, order: bookingOrder, savedBookings, setBooking, removeSavedBooking } = useBooking();
  // Staff/admin get the full discrete 1-25 kg weight dropdown ONLY while
  // actually correcting a real, already-placed order (bookingOrder.id set —
  // see AdminDashboard.jsx's "Edit order", the only place that passes a
  // real order into booking context). A staff member just using the Quote
  // page themselves — straight from Home's instant-booking teaser, or
  // typing into this page directly — gets the exact same collapsed
  // "1-5 kg" + 6-25 list a customer sees; otherwise a "1-5 kg" picked on
  // Home would land here silently blanked out (see hydrateItems below),
  // breaking both the dropdown and the auto-fetch-on-arrival effect.
  const isCorrectingExistingOrder = isStaffUser && Boolean(bookingOrder?.id);
  // An emailed "Continue booking" link carries its own state via ?resume=
  // rather than BookingContext (a fresh page load has none yet) — it wins
  // over whatever's already in context.
  const [resumeInput] = useState(parseResumeParam);
  // A completed (paid/labeled) order left over in context from a previous,
  // already-finished booking must NOT bleed into a new one — only an
  // order still actually in progress (or one staff are deliberately
  // editing) should carry forward to prefill this page's own
  // origin/destination/weight fields AND Details.jsx's address fields.
  // Otherwise a guest who already placed and paid for an order still sees
  // that old quote pre-filled here on their next visit to Book, and a
  // second guest in the same tab sees the previous customer's name/
  // address auto-filled, which looks like a data leak.
  const orderStillInProgress = bookingOrder && (['UNFINISHED', 'PENDING_PAYMENT'].includes(bookingOrder.status) || isStaffUser);
  const quoteInput = resumeInput || (orderStillInProgress || !bookingOrder ? contextQuoteInput : null);
  const carryOverOrder = orderStillInProgress ? bookingOrder : null;
  const [countries, setCountries] = useState([]);
  const [destinationCountryCode, setDestinationCountryCode] = useState(quoteInput?.destinationCountryCode || 'AU');
  // Ireland: quoteInput.destinationPostcode carries the matched routing key
  // (for pricing), not what the customer actually typed — the input itself
  // should keep showing their full Eircode (destinationEircode) instead.
  const [destinationPostcode, setDestinationPostcode] = useState(
    quoteInput?.destinationCountryCode === 'IE' && quoteInput?.destinationEircode
      ? quoteInput.destinationEircode
      : (quoteInput?.destinationPostcode || '')
  );
  const [destinationSuggestions, setDestinationSuggestions] = useState([]);
  const [destinationSuggestLoading, setDestinationSuggestLoading] = useState(false);
  // Set once a full postcode was actually looked up and came back with
  // zero matches in the Suggestion List data — same idea as originPostcodeNotFound.
  const [destinationPostcodeNotFound, setDestinationPostcodeNotFound] = useState(false);
  const [destinationPicked, setDestinationPicked] = useState(
    quoteInput?.destinationSuburb
      ? { postcode: quoteInput.destinationPostcode, suburb: quoteInput.destinationSuburb, state: quoteInput.destinationState }
      : null
  );
  const [destinationFocused, setDestinationFocused] = useState(false);
  const destinationDebounceRef = useRef(null);
  const destinationInputRef = useRef(null);
  const destinationPickingRef = useRef(false);
  const [originPostcode, setOriginPostcode] = useState(quoteInput?.originPostcode || '');
  const [originSuggestions, setOriginSuggestions] = useState([]);
  const [originSuggestLoading, setOriginSuggestLoading] = useState(false);
  // Set once a full 6-digit pincode was actually looked up and came back
  // with zero matches in the Suggestion List data.
  const [originPostcodeNotFound, setOriginPostcodeNotFound] = useState(false);
  const [originPicked, setOriginPicked] = useState(quoteInput?.originSuburb ? { suburb: quoteInput.originSuburb, state: quoteInput.originState } : null);
  const [originFocused, setOriginFocused] = useState(false);
  const originDebounceRef = useRef(null);
  const [items, setItems] = useState(() => hydrateItems(quoteInput, isCorrectingExistingOrder));
  const [quotes, setQuotes] = useState(selectedQuote ? [selectedQuote] : null);
  const [selected, setSelected] = useState(selectedQuote || null);
  // False only once the backend has actually said this origin state isn't
  // serviceable yet (see getInstantQuote) — real prices still render, just
  // dimmed under a "Coming Soon" banner, and booking is blocked from here.
  const [originServiceable, setOriginServiceable] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Gates the red invalid-field styling, same pattern as Details.jsx — off
  // until a submit first fails validation.
  const [showValidation, setShowValidation] = useState(false);
  const quoteFormRef = useRef(null);
  const resultsRef = useRef(null);

  // Both entry points — this page's own form submit and Home's "Get
  // instant quote" teaser (which lands here with autoFetch and triggers
  // the same fetchQuotes) — funnel through this same `quotes` state, so
  // scrolling it to center on arrival covers both without extra wiring.
  // Exception: arriving "back" from Details.jsx remounts this page with
  // `quotes` already populated (BookingContext's selectedQuote survives
  // navigation) — that should land at the top of the page like a fresh
  // visit, not jump straight to the results. Deliberately NOT keyed off
  // useNavigationType()'s POP/PUSH — a fresh direct visit to this page is
  // ALSO reported as POP (it's the browser's very first history action),
  // which would wrongly treat every first-time visit as "came back" and
  // scroll to top instead of centering. Details.jsx's "← Back" button
  // flags this explicitly via location state instead, which a real
  // browser Back/Forward to that same history entry preserves too.
  const location = useLocation();
  // One-shot: only the very first quotes render after arriving via Back
  // should scroll to top — once consumed, editing the form and requesting
  // a fresh quote on this same page visit must center on the results like
  // any other quote request, not keep jumping to the top forever.
  const [cameFromBack, setCameFromBack] = useState(Boolean(location.state?.cameFromBack));
  useEffect(() => {
    if (!quotes) return;
    if (cameFromBack) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setCameFromBack(false);
    } else if (resultsRef.current) {
      // 'start' (not 'center') — these cards can be taller than the
      // viewport on mobile, and centering a block taller than the screen
      // scrolls its top edge (the "Choose a service" heading) above the
      // visible area while its bottom (Select/Continue) is still cut off
      // below it. Aligning to the top at least guarantees the heading and
      // as much of the first card as fits are visible without scrolling.
      resultsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotes]);
  const [emailAddress, setEmailAddress] = useState(user?.email || '');
  const [emailStatus, setEmailStatus] = useState('');
  const [showEmailModal, setShowEmailModal] = useState(false);
  // Air freight rates can move day to day — a customer returning via an
  // emailed quote's "Continue booking" link days later may see different
  // numbers than what they were originally sent. resumeInput.quotedPrices
  // (set at email-send time, see emailQuote in the backend) lets the
  // auto-fetch effect below detect that drift and explain it rather than
  // silently showing a different total than what was emailed.
  const [showPriceChangedModal, setShowPriceChangedModal] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    client.get('/quote/countries').then(({ data }) => setCountries(data.countries)).catch(() => {});
  }, []);

  // Re-fetch the full rate list (not just the previously selected service)
  // when returning to this page with a quote already in progress.
  useEffect(() => {
    if (!quoteInput || quoteInput.pricingPending || !selectedQuote) return;
    client
      .post('/quote', {
        destinationCountryCode: quoteInput.destinationCountryCode,
        destinationPostcode: quoteInput.destinationPostcode,
        items: quoteInput.items,
        originPostcode: quoteInput.originPostcode,
        originState: quoteInput.originState,
      })
      .then(({ data }) => {
        setQuotes(data.quotes);
        setOriginServiceable(data.originServiceable !== false);
        const match = data.quotes.find((q) => q.service.code === selectedQuote.service.code);
        setSelected(match || selectedQuote);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // If the customer already filled in origin, destination, and weight on
  // the Home page instant-booking box (or clicked "Continue booking" from
  // an emailed quote), don't make them click "Get instant quote" again
  // here — fetch and show services right away.
  useEffect(() => {
    if (resumeInput) window.history.replaceState({}, '', '/quote');
    if (!quoteInput?.autoFetch || !destinationCountryCode || !destinationPostcode || !originPostcode) return;
    const parsedItems = buildItemsPayload();
    if (parsedItems) {
      fetchQuotes(parsedItems).then((fetched) => {
        if (!fetched || !resumeInput?.quotedPrices) return;
        const changed = fetched.some((q) => {
          const emailed = resumeInput.quotedPrices[q.service.code];
          // >1 rupee of drift, not float/rounding noise.
          return emailed != null && Math.abs(emailed - q.pricing.grandTotal) > 1;
        });
        if (changed) setShowPriceChangedModal(true);
      });
    }
    setBooking({ quoteInput: { ...quoteInput, autoFetch: false } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateItem(idx, field, value) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: value } : it)));
  }

  // Any edit to a pricing-relevant field after quotes are already shown
  // invalidates them — the displayed services/prices no longer match what's
  // in the form, so hide them until the customer re-requests a quote.
  // showDims (just expanding the dimensions box, before typing anything) is
  // deliberately excluded — that alone doesn't change what would be priced.
  const pricingSignature = JSON.stringify({
    originPostcode,
    destinationCountryCode,
    destinationPostcode,
    items: items.map((it) => ({
      itemType: it.itemType,
      weightPreset: it.weightPreset,
      quantity: it.quantity,
      lengthCm: it.lengthCm,
      widthCm: it.widthCm,
      heightCm: it.heightCm,
    })),
  });
  const skipNextInvalidateRef = useRef(true);
  useEffect(() => {
    if (skipNextInvalidateRef.current) {
      skipNextInvalidateRef.current = false;
      return;
    }
    setQuotes(null);
    setSelected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pricingSignature]);

  // Origin (pickup) postcode autocomplete — same India-only suggestion
  // dataset used on the Details page's address forms, offered here too so
  // the quote can reflect origin-zone pricing from the start, and so
  // Details.jsx can pre-fill the sender's postcode/city/state from it.
  function handleOriginPostcodeChange(raw) {
    const v = sanitizePostcode(raw, 'IN');
    setOriginPostcode(v);
    setOriginPicked(null);
    setOriginPostcodeNotFound(false);
    clearTimeout(originDebounceRef.current);
    if (!/^\d{6}$/.test(v)) {
      setOriginSuggestions([]);
      setOriginSuggestLoading(false);
      return;
    }
    setOriginSuggestLoading(true);
    originDebounceRef.current = setTimeout(() => {
      client.get('/quote/postcode-suggestions', { params: { postcode: v } })
        .then(({ data }) => {
          setOriginSuggestions(data.suggestions);
          setOriginPostcodeNotFound(data.suggestions.length === 0);
        })
        .catch(() => setOriginSuggestions([]))
        .finally(() => setOriginSuggestLoading(false));
    }, 400);
  }

  function pickOriginSuggestion(s) {
    setOriginPicked(s);
    setOriginSuggestions([]);
    setOriginPostcodeNotFound(false);
    // Tapping a suggestion doesn't actually blur the input (see the
    // onMouseDown preventDefault below, needed so the dropdown survives
    // long enough for the click to land) — without this, the field keeps
    // showing the raw typed digits instead of switching to the picked
    // suggestion's formatted display until a later real blur happens
    // (e.g. the on-screen keyboard closing), which reads as the selection
    // "not working" until then.
    setOriginFocused(false);
  }

  // Destination postcode autocomplete — same pattern as origin, but scoped
  // to whichever country is selected. Real postcode data only exists for
  // India (origin side) so far; other countries will just show no matches
  // until their data is imported, which is expected for now.
  function handleDestinationCountryChange(code) {
    setDestinationCountryCode(code);
    setDestinationPostcode('');
    setDestinationPicked(null);
    setDestinationSuggestions([]);
    setDestinationSuggestLoading(false);
    setDestinationPostcodeNotFound(false);
    clearTimeout(destinationDebounceRef.current);
  }

  function handleDestinationPostcodeChange(raw) {
    const v = sanitizePostcode(raw, destinationCountryCode);
    setDestinationPostcode(v);
    setDestinationPicked(null);
    setDestinationPostcodeNotFound(false);
    clearTimeout(destinationDebounceRef.current);
    if (!isReadyForSuggestions(v, destinationCountryCode) || !destinationCountryCode) {
      setDestinationSuggestions([]);
      setDestinationSuggestLoading(false);
      return;
    }
    setDestinationSuggestLoading(true);
    destinationDebounceRef.current = setTimeout(() => {
      client.get('/quote/postcode-suggestions', { params: { postcode: v, countryCode: destinationCountryCode } })
        .then(({ data }) => {
          setDestinationSuggestions(data.suggestions);
          setDestinationPostcodeNotFound(data.suggestions.length === 0);
        })
        .catch(() => setDestinationSuggestions([]))
        .finally(() => setDestinationSuggestLoading(false));
    }, 400);
  }

  function pickDestinationSuggestion(s) {
    // Collapses the on-screen keyboard on tap, same as the origin field —
    // the input never blurs naturally here (onMouseDown preventDefault on
    // the suggestion button blocks it, so the list survives long enough for
    // the click to land), so it's forced explicitly. For every country but
    // Ireland, the state updates below run in the same batch and overwrite
    // whatever the resulting onBlur's own (stale-closure) cleanup set, so
    // the final values are always this function's, not blur's — but IE
    // deliberately skips re-setting destinationPostcode (see below), so
    // without this ref guard, onBlur's stale-closure cleanup was the only
    // thing left to run and wiped the customer's typed Eircode to ''.
    destinationPickingRef.current = true;
    destinationInputRef.current?.blur();
    // Ireland: the input holds the customer's own full Eircode, not the
    // 3-character routing key `s.postcode` matched against — overwriting it
    // would throw away the exact-building detail they just typed.
    if (destinationCountryCode !== 'IE') setDestinationPostcode(s.postcode);
    setDestinationPicked(s);
    setDestinationSuggestions([]);
    setDestinationPostcodeNotFound(false);
    // Same reasoning as pickOriginSuggestion above.
    setDestinationFocused(false);
  }

  // Ireland: send the matched routing key for pricing/zone/airport
  // resolution (that's what PostcodeSuggestion is keyed by), but keep the
  // customer's own full Eircode alongside so Details.jsx can auto-fill the
  // exact-building field with it.
  function destinationPostcodeForApi() {
    return destinationCountryCode === 'IE' && destinationPicked ? destinationPicked.postcode : destinationPostcode;
  }
  // Only ever carry forward a complete Eircode — an incomplete one has no
  // business being "auto-filled" (and, since Details.jsx locks this field
  // once it's non-empty, saving a partial value here would leave the
  // customer stuck with a wrong, un-editable Eircode).
  function destinationEircodeForApi() {
    return destinationCountryCode === 'IE' && destinationPostcode.replace(/\s+/g, '').length >= 7 ? destinationPostcode : undefined;
  }

  function addItem() {
    setItems((prev) => [...prev, emptyItem()]);
  }

  function removeItem(idx) {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  }

  const isPickupOnly = items.some((it) => it.weightPreset === 'NOT_SURE');

  function buildItemsPayload() {
    const parsed = [];
    for (const it of items) {
      const resolved = resolveWeightPreset(it.weightPreset);
      if (!resolved) return null;
      parsed.push({
        itemType: it.itemType,
        actualWeightKg: resolved.actualWeightKg,
        // Only set when true — staff correcting the real weight afterward
        // (picking a discrete value) clears it back off, same as omitting.
        weightUnconfirmed: resolved.weightUnconfirmed || undefined,
        // Dimensions are optional — if left blank, pricing assumes actual
        // weight is the chargeable weight (skips the volumetric calc).
        lengthCm: it.lengthCm ? Number(it.lengthCm) : undefined,
        widthCm: it.widthCm ? Number(it.widthCm) : undefined,
        heightCm: it.heightCm ? Number(it.heightCm) : undefined,
        quantity: Number(it.quantity) || 1,
      });
    }
    return parsed;
  }

  // Shared by the form submit and the auto-fetch-on-arrival effect below —
  // both need the exact same "fetch and display services" behavior.
  async function fetchQuotes(parsedItems) {
    setLoading(true);
    setQuotes(null);
    setSelected(null);
    try {
      const { data } = await client.post('/quote', {
        destinationCountryCode,
        destinationPostcode,
        items: parsedItems,
        originPostcode: originPostcode || undefined,
        originState: originPicked?.state || undefined,
      });
      setQuotes(data.quotes);
      setOriginServiceable(data.originServiceable !== false);
      return data.quotes;
    } catch (err) {
      setError(err.response?.data?.error || 'Could not get a quote — please check the details and try again.');
      return null;
    } finally {
      setLoading(false);
    }
  }

  async function submitQuote(e) {
    e.preventDefault();
    setError('');
    setEmailStatus('');

    if (!quoteFormRef.current.checkValidity()) {
      setShowValidation(true);
      const firstInvalid = quoteFormRef.current.querySelector(':invalid');
      firstInvalid?.focus();
      firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    if (originPostcodeNotFound) {
      setError('Postcode issue, please contact +919108038783.');
      return;
    }

    if (destinationPostcodeNotFound) {
      setError('Postcode issue, please contact +919108038783.');
      return;
    }

    if (destinationCountryCode === 'IE' && destinationPostcode.replace(/\s+/g, '').length < 7) {
      setError('Please enter your full 7-character Eircode.');
      return;
    }

    if (isPickupOnly) {
      const pickupItems = items.map((it) => ({ itemType: it.itemType, quantity: Number(it.quantity) || 1 }));
      const countryObj = countries.find((c) => c.countryCode === destinationCountryCode);
      setBooking({
        quoteInput: {
          destinationCountryCode,
          destinationCountryName: countryObj?.countryName || destinationCountryCode,
          destinationPostcode: destinationPostcodeForApi(),
          destinationEircode: destinationEircodeForApi(),
          destinationSuburb: destinationPicked?.suburb,
          destinationState: destinationPicked?.state,
          items: pickupItems,
          pricingPending: true,
          originPostcode: originPostcode || undefined,
          originSuburb: originPicked?.suburb,
          originState: originPicked?.state,
        },
        selectedQuote: null,
        // Preserve an in-progress order (e.g. an admin/staff "Edit order"
        // session, or a customer resubmitting after navigating back) rather
        // than always starting a fresh booking.
        order: carryOverOrder,
      });
      navigate('/details');
      return;
    }

    const parsedItems = buildItemsPayload();
    if (!parsedItems) {
      setError('Please select a weight for every item.');
      return;
    }

    await fetchQuotes(parsedItems);
  }

  // "Edit" on a saved booking from this list — same simple swap Details.jsx
  // itself uses for the "nothing currently in progress" case (loadBookingForEdit):
  // this page never holds anything worth guarding against losing the way
  // Details.jsx's two full address forms do, so there's no confirm prompt
  // here, just a direct switch straight to editing that order's details.
  function editSavedBooking(booking) {
    removeSavedBooking(booking.id);
    setBooking({ order: booking, quoteInput: quoteInputFromOrder(booking), selectedQuote: selectedQuoteFromOrder(booking), bookedAt: Date.now() });
    navigate('/details');
  }

  function continueToDetails() {
    if (!selected) return;
    const parsedItems = buildItemsPayload();
    setBooking({
      quoteInput: {
        destinationCountryCode,
        destinationPostcode: destinationPostcodeForApi(),
        destinationEircode: destinationEircodeForApi(),
        destinationSuburb: destinationPicked?.suburb,
        destinationState: destinationPicked?.state,
        items: parsedItems,
        originPostcode: originPostcode || undefined,
        originSuburb: originPicked?.suburb,
        originState: originPicked?.state,
      },
      selectedQuote: selected,
      order: carryOverOrder,
    });
    navigate('/details');
  }

  function openEmailModal() {
    setEmailStatus('');
    setShowEmailModal(true);
  }

  async function emailQuote(e) {
    e.preventDefault();
    if (!emailAddress) return;
    const parsedItems = buildItemsPayload();
    setEmailStatus('sending');
    try {
      await client.post('/quote/email', {
        email: emailAddress,
        destinationCountryCode,
        destinationPostcode: destinationPostcodeForApi(),
        destinationSuburb: destinationPicked?.suburb,
        destinationState: destinationPicked?.state,
        items: parsedItems,
        originPostcode: originPostcode || undefined,
        originSuburb: originPicked?.suburb,
        originState: originPicked?.state,
      });
      setEmailStatus('sent');
    } catch (err) {
      setEmailStatus(err.response?.data?.error || 'Could not send the email.');
    }
  }

  return (
    <div>
      {/* No visual slot for a page heading in this card-based layout (see
          "Instant Booking" h3 below) — this gives the page a real <h1> for
          SEO/accessibility without changing how it looks. */}
      <h1 className="sr-only">Get an International Courier Quote from India</h1>
      <div id="stepper-quote"><Stepper activeKey="quote" /></div>
      <div className="section" style={{ paddingTop: 20, maxWidth: 820, margin: '0 auto' }}>
        <SavedBookingsList savedBookings={savedBookings} onEdit={editSavedBooking} removeSavedBooking={removeSavedBooking} loading={loading} />

        <form
          ref={quoteFormRef}
          noValidate
          className={`card instant-booking-form ${showValidation ? 'validate-shown' : ''}`}
          style={{ marginBottom: 28, overflow: 'hidden' }}
          onSubmit={submitQuote}
        >
          <div className="ib-body" style={{ padding: 28 }}>
          <div className="ib-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
            <h3 style={{ fontSize: 17, whiteSpace: 'nowrap' }}>Instant Booking</h3>
          </div>

          <div className="grid-2">
            <div className="field" style={{ position: 'relative' }}>
              <label>Origin<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
              <div className="input-group" style={{ position: 'relative' }}>
                <FlagCountrySelect value="IN" options={['IN']} disabled hideArrow />
                <input
                  required
                  minLength={getPostcodeMinLength('IN')}
                  placeholder="Pickup pincode"
                  value={originFocused || !originPicked ? originPostcode : formatPostcodeSuggestion(originPostcode, originPicked.suburb, originPicked.state)}
                  onChange={(e) => handleOriginPostcodeChange(e.target.value)}
                  onFocus={() => setOriginFocused(true)}
                  onBlur={() => setOriginFocused(false)}
                />
                {originSuggestLoading && (
                  <div style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)' }}>
                    <LoadingLogo size={18} style={{ padding: 0 }} />
                  </div>
                )}
              </div>
              {originSuggestions.length > 0 && (
                <div className="card" style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, padding: 6, maxHeight: 220, overflowY: 'auto', zIndex: 20 }}>
                  {originSuggestions.map((s, i) => (
                    <button type="button" key={i} className="acct-menu-item" onClick={() => pickOriginSuggestion(s)}>
                      {formatPostcodeSuggestion(originPostcode, s.suburb, s.state)}
                    </button>
                  ))}
                </div>
              )}
              {originPostcodeNotFound ? (
                <p style={{ fontSize: 12, color: 'var(--danger)', marginTop: 6 }}>Postcode issue, please contact +919108038783.</p>
              ) : (
                <p style={{ fontSize: 11.5, color: showValidation && isPostcodeIncomplete(originPostcode, 'IN') ? 'var(--danger)' : 'var(--slate-light)', marginTop: 6 }}>{getPostcodeRule('IN').hint}</p>
              )}
            </div>
            <div className="field" style={{ position: 'relative' }}>
              <label>Destination<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
              <div className="input-group" style={{ position: 'relative' }}>
                <FlagCountrySelect
                  value={destinationCountryCode}
                  options={countries.map((c) => c.countryCode)}
                  onChange={handleDestinationCountryChange}
                />
                <input
                  ref={destinationInputRef}
                  required
                  minLength={getPostcodeMinLength(destinationCountryCode)}
                  placeholder={getDestinationFieldLabel(destinationCountryCode)}
                  disabled={!destinationCountryCode}
                  value={destinationFocused || !destinationPicked ? destinationPostcode : formatPostcodeSuggestion(destinationPostcode, destinationPicked.suburb, destinationPicked.state, destinationCountryCode)}
                  onChange={(e) => handleDestinationPostcodeChange(e.target.value)}
                  onFocus={() => setDestinationFocused(true)}
                  onBlur={() => {
                    setDestinationFocused(false);
                    // Same reasoning as Home.jsx's identical field: a click
                    // on a suggestion also blurs this input first, but
                    // pickDestinationSuggestion re-sets the postcode right
                    // after — except for Ireland, which deliberately skips
                    // that re-set, so the ref guard below skips this
                    // cleanup specifically for that pick. This still runs
                    // when the customer clicks away without picking one.
                    if (destinationPickingRef.current) {
                      destinationPickingRef.current = false;
                      return;
                    }
                    if (!destinationPicked && destinationSuggestions.length > 0) {
                      setDestinationPostcode('');
                      setDestinationSuggestions([]);
                      setDestinationPostcodeNotFound(false);
                    }
                  }}
                />
                {destinationSuggestLoading && (
                  <div style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)' }}>
                    <LoadingLogo size={18} style={{ padding: 0 }} />
                  </div>
                )}
              </div>
              {destinationSuggestions.length > 0 && (
                <div className="card" style={{ position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 4, padding: 6, maxHeight: 220, overflowY: 'auto', zIndex: 20 }}>
                  {destinationSuggestions.map((s, i) => (
                    <button
                      type="button"
                      key={i}
                      className="acct-menu-item"
                      // Same reasoning as Home.jsx's identical list — without
                      // this, the blur handler's cleanup unmounts this list
                      // before the click ever lands, since blur fires first.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pickDestinationSuggestion(s)}
                    >
                      {formatPostcodeSuggestion(s.postcode, s.suburb, s.state, destinationCountryCode)}
                    </button>
                  ))}
                </div>
              )}
              {destinationCountryCode && (
                destinationPostcodeNotFound ? (
                  <p style={{ fontSize: 12, color: 'var(--danger)', marginTop: 6 }}>Postcode issue, please contact +919108038783.</p>
                ) : (
                  <p style={{ fontSize: 11.5, color: showValidation && isPostcodeIncomplete(destinationPostcode, destinationCountryCode) ? 'var(--danger)' : 'var(--slate-light)', marginTop: 6 }}>{getPostcodeRule(destinationCountryCode).hint}</p>
                )
              )}
            </div>
          </div>

          {items.map((it, idx) => (
            <div className="field" style={{ marginTop: 14 }} key={idx}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label>Item {idx + 1}<span style={{ color: 'var(--danger)', fontSize: 12 }}> *</span></label>
                {items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeItem(idx)}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4, width: 'fit-content',
                      background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                      color: '#DC2626', fontSize: 12, fontWeight: 700,
                    }}
                  >
                    🗑 Remove
                  </button>
                )}
              </div>
              <div className="item-row equal">
                <select className="select" value={it.itemType} onChange={(e) => updateItem(idx, 'itemType', e.target.value)}>
                  <option>Box</option>
                  <option>Pallet</option>
                  <option>Document</option>
                </select>
                <select required className="select" value={it.weightPreset} onChange={(e) => updateItem(idx, 'weightPreset', e.target.value)}>
                  <option value="">Weight (kg)</option>
                  <option value="NOT_SURE">Not sure, book pickup</option>
                  {(isCorrectingExistingOrder ? STAFF_WEIGHT_OPTIONS : CUSTOMER_WEIGHT_OPTIONS).map((w) => <option key={w}>{w}</option>)}
                </select>
                <div className="qty-stepper">
                  <button type="button" onClick={() => updateItem(idx, 'quantity', Math.max(1, it.quantity - 1))}>–</button>
                  <div className="val"><span className="qty-tag">Qty</span><span className="qty-num">{String(it.quantity).padStart(2, '0')}</span></div>
                  <button type="button" onClick={() => updateItem(idx, 'quantity', it.quantity + 1)}>+</button>
                </div>
              </div>

              {it.weightPreset === 'NOT_SURE' ? (
                <p style={{ fontSize: 12.5, color: 'var(--slate)', marginTop: 8 }}>
                  We'll weigh and measure this at pickup, then collect payment.
                </p>
              ) : (
                <>
                  {!it.showDims && maxDimsHint(it.weightPreset) && (
                    <p style={{ fontSize: 12, color: 'var(--slate-light)', marginTop: 8 }}>
                      Max allowed dimensions for this weight: {maxDimsHint(it.weightPreset)}
                    </p>
                  )}
                  {it.showDims ? (
                    <>
                      <div className="item-row equal dims-row" style={{ marginTop: 8 }}>
                        <div>
                          <div className="lbl" style={{ marginBottom: 4 }}>Length (cm)</div>
                          <input className="input" type="number" min="1" value={it.lengthCm} onChange={(e) => updateItem(idx, 'lengthCm', e.target.value)} />
                        </div>
                        <div>
                          <div className="lbl" style={{ marginBottom: 4 }}>Width (cm)</div>
                          <input className="input" type="number" min="1" value={it.widthCm} onChange={(e) => updateItem(idx, 'widthCm', e.target.value)} />
                        </div>
                        <div>
                          <div className="lbl" style={{ marginBottom: 4 }}>Height (cm)</div>
                          <input className="input" type="number" min="1" value={it.heightCm} onChange={(e) => updateItem(idx, 'heightCm', e.target.value)} />
                        </div>
                      </div>
                      {(() => {
                        const note = volumetricWeightNote(it);
                        if (!note) return null;
                        return (
                          <p style={{ fontSize: 12.5, color: 'var(--danger)', marginTop: 8, fontWeight: 600 }}>
                            Volumetric weight ({note.l} × {note.w} × {note.h}) / {STANDARD_DIVISOR} = {note.volumetricWeightKg} kg is greater than actual weight of {note.actualWeightKg} kg. So, chargeable weight is {note.volumetricWeightKg} kg.
                          </p>
                        );
                      })()}
                      <div className="ib-add-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
                        <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>
                          (<a href="#" style={{ color: 'var(--cobalt)', fontWeight: 700 }} onClick={(e) => {
                            e.preventDefault();
                            // Collapses the box only — doesn't clear
                            // lengthCm/widthCm/heightCm. Those values still
                            // get sent for pricing/booking either way (see
                            // buildItemsPayload, which doesn't check
                            // showDims), so wiping them here used to change
                            // pricingSignature and silently invalidate an
                            // already-fetched quote even though nothing
                            // pricing-relevant actually changed.
                            updateItem(idx, 'showDims', false);
                          }}>Hide dimensions</a>)
                        </p>
                        {idx === items.length - 1 && !isPickupOnly && (
                          <a href="#" style={{ fontSize: 13, fontWeight: 700, color: 'var(--cobalt)', whiteSpace: 'nowrap' }} onClick={(e) => { e.preventDefault(); addItem(); }}>+ Add Item</a>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="ib-add-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
                      <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>
                        (<a href="#" style={{ color: 'var(--cobalt)', fontWeight: 700 }} onClick={(e) => { e.preventDefault(); updateItem(idx, 'showDims', true); }}>Click here</a>, if dimensions are known)
                      </p>
                      {idx === items.length - 1 && !isPickupOnly && (
                        <a href="#" style={{ fontSize: 13, fontWeight: 700, color: 'var(--cobalt)', whiteSpace: 'nowrap' }} onClick={(e) => { e.preventDefault(); addItem(); }}>+ Add Item</a>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          ))}

          {error && <div className="error-text" style={{ marginTop: 14 }}>{error}</div>}

          <button className="btn btn-primary block ib-submit" style={{ marginTop: 20 }} disabled={loading}>
            {isPickupOnly ? 'Book pickup →' : loading ? 'Calculating…' : 'Get instant quote'}
          </button>
          </div>
        </form>

        {quotes && originPostcode && destinationCountryCode && (
          <div ref={resultsRef} className="quote-results" style={{ position: 'relative' }}>
            {/* Rendered inside this block (not unconditionally at the top of
                the page) so resultsRef.current is already set by the time
                BackToTop's own mount effect runs — a ref that's still null
                on first mount never gets picked up later, since the effect
                has nothing in its dependency array to re-run on. */}
            <BackToTop targetRef={resultsRef} />
            {showPriceChangedModal ? (
              <div style={{ position: 'absolute', inset: 0, zIndex: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                <div className="card" style={{ padding: '22px 26px', textAlign: 'center', maxWidth: 380, boxShadow: '0 8px 24px rgba(0,0,0,.12)' }}>
                  <div style={{ fontSize: 17, fontWeight: 700, color: 'var(--navy)', marginBottom: 8 }}>Prices have updated since your email</div>
                  <p style={{ fontSize: 13, color: 'var(--slate)', lineHeight: 1.5, marginBottom: 16 }}>
                    Air freight charges are volatile and can change day to day. We always work to give you the best price in the market, backed by our Price Beat Guarantee — what you see below reflects today's rates.
                  </p>
                  <button type="button" className="btn btn-primary" onClick={() => setShowPriceChangedModal(false)}>See today's prices</button>
                </div>
              </div>
            ) : !originServiceable && (
              <div style={{ position: 'absolute', inset: 0, zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
                <div className="card" style={{ padding: '20px 28px', textAlign: 'center', boxShadow: '0 8px 24px rgba(0,0,0,.12)' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--navy)', marginBottom: 6 }}>🚧 Coming soon</div>
                  <p style={{ fontSize: 13.5, color: 'var(--slate)', maxWidth: 320 }}>
                    We're not picking up from this state just yet — these are the real rates, but booking isn't open here yet.
                  </p>
                </div>
              </div>
            )}
            <div style={(!originServiceable || showPriceChangedModal) ? { opacity: 0.35, pointerEvents: 'none', userSelect: 'none' } : undefined}>
            <h3 className="h-md" style={{ marginBottom: 16 }}>Choose a service</h3>
            {quotes.map((q) => {
              const isSelected = selected?.service.code === q.service.code;
              const isExpress = q.service.code === 'EXPRESS';
              const eta = estimatedDeliveryRange(q.service.transitDaysMin, q.service.transitDaysMax);
              return (
                <div
                  key={q.service.code}
                  className={`rate-card ${isExpress ? 'rate-card-express' : 'rate-card-economy'} ${isSelected ? 'selected' : ''}`}
                  onClick={() => setSelected(q)}
                  style={{ cursor: 'pointer' }}
                >
                  <div className="rate-left">
                    <div className="rate-name">{q.service.name}</div>
                    <div className="rate-meta">{q.service.transitDays} business days</div>
                    <div className="rate-eta-pill">
                      Est. delivery <b>{eta}</b>
                    </div>
                  </div>
                  <div className="rate-price-chip">
                    <div className="rate-price-unit">₹{q.pricing.unitPrice} <span>/ kg</span></div>
                    <div className="rate-price-total">₹{q.pricing.grandTotal.toFixed(2)}</div>
                    <div className="rate-price-note">{q.weight.chargeableWeightKg} kg billed</div>
                  </div>
                  <button type="button" className={isSelected ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'}>
                    {isSelected ? 'Selected' : 'Select'}
                  </button>
                </div>
              );
            })}

            <div className="quote-total-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: 18, paddingTop: 18, borderTop: '1px dashed var(--line)', flexWrap: 'wrap', gap: 16 }}>
              <span style={{ fontSize: 13, color: 'var(--slate)', paddingTop: 4 }}>
                {selected ? 'Total for this shipment' : 'Select a service to see the total'}
              </span>
              <div style={{ textAlign: 'right' }}>
                {selected && (
                  <>
                    <div className="mono quote-total-amt" style={{ fontSize: 24, fontWeight: 700, color: 'var(--navy)' }}>₹{selected.pricing.grandTotal.toFixed(2)}</div>
                    <div style={{ fontSize: 12, color: 'var(--slate-light)' }}>{selected.weight.chargeableWeightKg.toFixed(2)} kg billed</div>
                  </>
                )}

                <div className="quote-total-actions" style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 14, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-outline" onClick={openEmailModal}>
                    ✉️ Email quote
                  </button>
                  <button type="button" className="btn btn-primary" style={{ padding: '14px 32px' }} onClick={continueToDetails} disabled={!selected || !originServiceable}>
                    {selected ? 'Continue to details →' : 'Select to continue'}
                  </button>
                </div>
              </div>
            </div>
            </div>
          </div>
        )}
      </div>

      <div className={`modal-overlay ${showEmailModal ? 'open' : ''}`} onClick={() => setShowEmailModal(false)}>
        <div className="modal-box" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
          <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <h3 style={{ fontSize: 17 }}>Email this quote</h3>
            <button onClick={() => setShowEmailModal(false)} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer' }}>✕</button>
          </div>
          <p style={{ fontSize: 13, color: 'var(--slate)', marginBottom: 18 }}>We'll send the price breakdown to this address.</p>
          <form onSubmit={emailQuote}>
            <div className="field">
              <label>Email address</label>
              <input
                className="input"
                type="email"
                required
                placeholder="you@email.com"
                value={emailAddress}
                onChange={(e) => setEmailAddress(e.target.value)}
                disabled={emailStatus === 'sent'}
                autoFocus
              />
            </div>
            {emailStatus === 'sent' ? (
              <div style={{ fontSize: 13, color: 'var(--success)', marginTop: 14 }}>✓ Quote emailed to {emailAddress}.</div>
            ) : (
              <button type="submit" className="btn btn-primary block" style={{ marginTop: 16, padding: 12 }} disabled={!emailAddress || emailStatus === 'sending'}>
                {emailStatus === 'sending' ? 'Sending…' : 'Send'}
              </button>
            )}
            {emailStatus && emailStatus !== 'sent' && emailStatus !== 'sending' && <div className="error-text" style={{ marginTop: 10 }}>{emailStatus}</div>}
          </form>
        </div>
      </div>
    </div>
  );
}
