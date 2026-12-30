import { Fragment, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import client from '../api/client';
import { useAuth } from '../api/AuthContext';
import { useBooking } from '../api/BookingContext';
import LoadingLogo from '../components/LoadingLogo';
import CountryFlag from '../components/CountryFlag';
import FlagCountrySelect from '../components/FlagCountrySelect';
import WorldOpsMap from '../components/WorldOpsMap';
import BookingConfirmedToast from '../components/BookingConfirmedToast';
import BackToTop from '../components/BackToTop';
import { FaqItem, FaqJsonLd } from '../components/Faq';
import { getPostcodeRule, sanitizePostcode, getDestinationFieldLabel, isReadyForSuggestions, getPostcodeMinLength, isPostcodeIncomplete } from '../utils/postcodeRules';
import { formatPostcodeSuggestion } from '../utils/addressDisplay';
import { STANDARD_DIVISOR, maxDimsHint, volumetricWeightNote } from '../utils/volumetricWeight';
import { CUSTOMER_WEIGHT_OPTIONS, resolveWeightPreset } from '../utils/weightOptions';

const WEIGHT_OPTIONS = ['Not sure', ...CUSTOMER_WEIGHT_OPTIONS];

const COUNTRIES = [
  { name: 'India', code: 'IN' },
  { name: 'Australia', code: 'AU' },
  { name: 'Canada', code: 'CA' },
  { name: 'New Zealand', code: 'NZ' },
  { name: 'UK', code: 'GB' },
  { name: 'USA', code: 'US' },
  { name: 'Germany', code: 'DE' },
  { name: 'Malaysia', code: 'MY' },
  { name: 'Singapore', code: 'SG' },
  { name: 'South Africa', code: 'ZA' },
  { name: 'Ireland', code: 'IE' },
  { name: 'Netherlands', code: 'NL' },
  { name: 'Sweden', code: 'SE' },
  { name: 'UAE', code: 'AE' },
  { name: 'Saudi Arabia', code: 'SA' },
  { name: 'Kuwait', code: 'KW' },
  { name: 'France', code: 'FR' },
  { name: 'Portugal', code: 'PT' },
  { name: 'Spain', code: 'ES' },
  { name: 'Italy', code: 'IT' },
  { name: 'Switzerland', code: 'CH' },
  { name: 'Austria', code: 'AT' },
  { name: 'Poland', code: 'PL' },
];

const HIW_STEPS = [
  ['1', 'Make a booking', 'Get an instant quote and schedule your pickup online in minutes.'],
  ['2', 'We collect', 'Our courier picks up your package from your doorstep, on schedule.'],
  ['3', 'Delivery', 'Track every milestone until it lands safely at its destination.'],
];

const SHIP_CATEGORIES = [
  {
    tag: 'Door-to-door', bg: '#EAF0FF', accent: 'var(--cobalt)', title: 'Personal Cargo',
    desc: 'Everyday items and belongings, packed and shipped door to door.',
    items: ['Clothes & shoes', 'Sweets & pickles', 'Household goods', 'Gifts & packed foods'],
  },
  {
    tag: 'B2B & bulk', bg: 'var(--warn-bg)', accent: 'var(--warn)', title: 'Commercial Cargo',
    desc: 'B2B shipments and business inventory, handled at scale.',
    items: ['Goods for resale', 'Raw materials', 'Commercial samples', 'Business equipment'],
  },
  {
    tag: 'Specialised handling', bg: 'var(--success-bg)', accent: 'var(--success)', title: 'Project Cargo',
    desc: 'Specialised equipment for events, sport and healthcare.',
    items: ['Events equipment', 'Sports equipment', 'Medical & healthcare cargo'],
  },
];

const NEWS = [
  ['Warranty', 'Transit warranty now ₹1,50,000', 'Low-cost, high-coverage protection on every Premium shipment for just ₹1,000.',
    "Every Comonn shipment already includes ₹10,000 of transit warranty at no extra cost. For shipments carrying higher-value goods, you can now upgrade to full coverage of up to ₹1,50,000 for a flat ₹1,000 — no matter the shipment's actual value within that limit. If a parcel is lost or damaged in transit, the payout is processed directly against your original invoice, so there's no separate claims paperwork to chase. We recommend the upgrade for electronics, jewellery, or anything you wouldn't want to replace out of pocket."],
  ['USA', 'USA customs: what to expect', 'What customs clearance and documentation look like for parcels heading into the United States.',
    "Shipments to the United States clear through US Customs and Border Protection, and the documentation you provide at booking — an accurate description and declared value — is what determines how quickly that happens. Under-declaring value or using vague descriptions is the single biggest cause of customs delays and holds. Duties and import taxes, when applicable, are the receiver's responsibility and are collected on delivery, not at checkout. Dangerous goods and other restricted items are held at customs and returned, so it's worth checking our shipping policy before you book."],
  ['Packaging', 'Heavy-duty double-layer cartons', 'Export-quality cartons for just ₹1,000 — extra protection the whole journey.',
    "International shipments go through more handling than a domestic courier run — multiple hubs, customs screening, and a long-haul flight — so packaging matters more than people expect. Our heavy-duty double-layer cartons are built for exactly that: rigid corrugated walls on the outside, a cushioned inner layer for the contents, and reinforced edges that hold up under stacking. Add one to any booking for ₹1,000, or ask our team to pack fragile items on your behalf before pickup."],
  ['Middle East', 'Shipping to the Gulf, simplified', 'Clearer customs documentation and steady transit times on every UAE, Saudi Arabia and Kuwait route.',
    "UAE, Saudi Arabia, and Kuwait are among our most active destinations, and each has its own customs documentation requirements — commercial invoices, in particular, need to match what's declared at booking exactly. We've streamlined the paperwork our team generates for these routes so shipments clear faster and with fewer back-and-forth requests from customs. Transit times to the Gulf now sit consistently in the same 5-9 business day window as our other Economy routes, with Express available for anything time-sensitive."],
  ['Holiday Season', 'Freight bookings are open', 'Book early — freight volumes spike through December, and early slots mean your shipment lands before the holidays.',
    "December is our busiest month — both at origin, where pickup slots fill up fast, and at destination, where customs and last-mile couriers slow down under the seasonal volume. If you want a shipment to arrive before the holidays, we'd recommend booking at least 10-14 days ahead of your target date, longer for Economy service. Express shipments get priority handling through our network, but even that has limits once the peak truly sets in — so the earlier you book, the safer your timeline."],
];

const FAQS = [
  ['Which countries can I ship to with Comonn?', "We currently service 22 countries — Australia, Austria, Canada, France, Germany, Ireland, Italy, Kuwait, Malaysia, the Netherlands, New Zealand, Poland, Portugal, Saudi Arabia, Singapore, South Africa, Spain, Sweden, Switzerland, UAE, the UK, and the USA. Enter your destination on the Book page to get an instant, country-specific quote."],
  ['How is my shipping cost calculated?', "Price depends on the destination zone, chargeable weight (the greater of actual or volumetric weight), and the service you choose — Economy or Express. Enter your origin, destination, and parcel details on the Book page for an instant quote before you commit to anything."],
  ['How long does international delivery take?', 'Transit time depends on the destination and service level, typically ranging from 3-5 business days for Express to 5-9 business days for Economy. The exact estimate for your route is shown alongside your quote before you book.'],
  ['What items can I not ship?', "Dangerous goods are restricted across our network — lithium-ion batteries can't be sent via air freight, and all fluids must be drained from machine parts before shipping. You'll see the full list and acknowledge it during checkout."],
  ['Is my shipment insured?', "Yes — every shipment includes ₹10,000 of transit warranty free. You can upgrade to higher coverage, up to ₹1,50,000, for a small additional fee at checkout if you're shipping something valuable."],
  ['Can I track my order in real time?', "Yes — every shipment gets a tracking number the moment it's booked. Use the Track page to see live status updates from pickup all the way through customs clearance to final delivery."],
  ['Do you collect the package from my doorstep?', "Yes — once you book, our courier collects your package directly from your address on your scheduled pickup date, so you never need to visit a drop-off counter."],
  ['What happens if my price beat guarantee applies?', "Found a genuinely cheaper like-for-like quote elsewhere for the same route and service level? We'll beat it by 5% — just share the competing quote with our team before you book."],
  ['What is Comonn Storage and how does it work?', "Comonn Storage lets you rent a secure box at our facility to store belongings for as long as you need — book a box size online, drop off your items, and access or renew whenever you like."],
  ['What size storage boxes are available, and how is pricing worked out?', 'Box sizes range from small to large depending on how much you need to store. Pricing is a simple monthly rate per box size, shown upfront when you reserve — no hidden fees.'],
  ['Can I renew or extend my storage booking?', "Yes — from your account's My Box page, you can renew any active box for as many extra days as you need, right before or even after it expires, with payment handled securely online."],
  ['Is my stored property protected?', 'Yes — your box is kept in a secured, access-controlled facility, and your storage invoice and address details are always available in your account for reference.'],
];

function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M4 12h15M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { setBooking } = useBooking();
  const hiwSectionRef = useRef(null);
  const [showComingSoon, setShowComingSoon] = useState(false);
  const [openNews, setOpenNews] = useState(null);
  const [showPriceBeat, setShowPriceBeat] = useState(false);
  const [qty, setQty] = useState(1);
  const [trackId, setTrackId] = useState('');
  const [weightPreset, setWeightPreset] = useState('');
  const [showDims, setShowDims] = useState(false);
  // Only drives the mobile summary-bar toggle below (see .country-toggle-mobile) —
  // desktop always shows the full grid regardless of this value.
  const [countriesExpanded, setCountriesExpanded] = useState(false);
  const [lengthCm, setLengthCm] = useState('');
  const [widthCm, setWidthCm] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [originPostcode, setOriginPostcode] = useState('');
  const [originSuggestions, setOriginSuggestions] = useState([]);
  const [originSuggestLoading, setOriginSuggestLoading] = useState(false);
  // Set once a full 6-digit pincode was actually looked up and came back
  // with zero matches in the Suggestion List data — distinct from "haven't
  // finished typing yet" or "picked a suggestion already".
  const [originPostcodeNotFound, setOriginPostcodeNotFound] = useState(false);
  const [originPicked, setOriginPicked] = useState(null);
  const [originFocused, setOriginFocused] = useState(false);
  const originDebounceRef = useRef(null);
  const [countries, setCountries] = useState([]);
  const [destinationCountryCode, setDestinationCountryCode] = useState('AU');
  const [destinationPostcode, setDestinationPostcode] = useState('');
  const [destinationSuggestions, setDestinationSuggestions] = useState([]);
  const [destinationSuggestLoading, setDestinationSuggestLoading] = useState(false);
  // Set once a full postcode was actually looked up and came back with
  // zero matches in the Suggestion List data — same idea as originPostcodeNotFound.
  const [destinationPostcodeNotFound, setDestinationPostcodeNotFound] = useState(false);
  const [destinationPicked, setDestinationPicked] = useState(null);
  const [destinationFocused, setDestinationFocused] = useState(false);
  const destinationDebounceRef = useRef(null);
  const destinationInputRef = useRef(null);
  const destinationPickingRef = useRef(false);
  const [error, setError] = useState('');
  // Gates the red invalid-field styling, same pattern as Details.jsx — off
  // until a submit first fails validation.
  const [showValidation, setShowValidation] = useState(false);
  const bookingFormRef = useRef(null);

  useEffect(() => {
    client.get('/quote/countries').then(({ data }) => setCountries(data.countries)).catch(() => {});
  }, []);

  // Logged-out visitors see a "coming soon" notice on Home; logged-in users
  // (customer or admin/staff) get the page exactly as it works today.
  useEffect(() => {
    if (!authLoading && !user) setShowComingSoon(true);
  }, [authLoading, user]);

  // Same India-only postcode suggestion dataset used on the Details page —
  // offered here too so the pickup pincode carries forward to the Book
  // page (and from there, pre-fills the sender's address) instead of
  // having to be re-entered.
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

  // Home's instant-booking box is a teaser for the Book page's full form —
  // whatever's been entered here (origin pincode, destination, item
  // weight/dims/qty) carries over as quoteInput so Book page opens
  // pre-filled instead of making the customer start over. Used by both
  // "Get Instant Quote" and "+ Add Item", since both just hand off
  // to the real form. If all three (origin, destination, weight) are
  // already filled in, autoFetch tells the Book page to fetch and show
  // services immediately rather than making the customer click again.
  function goToBook(e) {
    e.preventDefault();
    setError('');

    if (!bookingFormRef.current.checkValidity()) {
      setShowValidation(true);
      const firstInvalid = bookingFormRef.current.querySelector(':invalid');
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

    const quoteInput = {};
    let hasData = false;
    if (originPostcode) {
      quoteInput.originPostcode = originPostcode;
      quoteInput.originSuburb = originPicked?.suburb;
      quoteInput.originState = originPicked?.state;
      hasData = true;
    }
    if (destinationCountryCode) {
      const countryObj = countries.find((c) => c.countryCode === destinationCountryCode);
      quoteInput.destinationCountryCode = destinationCountryCode;
      quoteInput.destinationCountryName = countryObj?.countryName || destinationCountryCode;
      // Ireland: send the matched routing key for pricing/zone/airport
      // resolution (that's what PostcodeSuggestion is keyed by), but keep
      // the customer's own full Eircode alongside so Details.jsx can
      // auto-fill the exact-building field with it.
      quoteInput.destinationPostcode = destinationCountryCode === 'IE' && destinationPicked ? destinationPicked.postcode : destinationPostcode;
      // Only ever carry forward a complete Eircode — an incomplete one has
      // no business being "auto-filled" (and, since Details.jsx locks this
      // field once it's non-empty, saving a partial value here would leave
      // the customer stuck with a wrong, un-editable Eircode).
      quoteInput.destinationEircode = destinationCountryCode === 'IE' && destinationPostcode.replace(/\s+/g, '').length >= 7 ? destinationPostcode : undefined;
      quoteInput.destinationSuburb = destinationPicked?.suburb;
      quoteInput.destinationState = destinationPicked?.state;
      hasData = true;
    }
    const hasWeight = weightPreset && weightPreset !== 'Not sure';
    if (weightPreset === 'Not sure') {
      quoteInput.items = [{ itemType: 'Box', quantity: qty }];
      quoteInput.pricingPending = true;
      hasData = true;
    } else if (hasWeight) {
      const resolved = resolveWeightPreset(weightPreset);
      quoteInput.items = [{
        itemType: 'Box',
        actualWeightKg: resolved.actualWeightKg,
        weightUnconfirmed: resolved.weightUnconfirmed || undefined,
        lengthCm: lengthCm ? Number(lengthCm) : undefined,
        widthCm: widthCm ? Number(widthCm) : undefined,
        heightCm: heightCm ? Number(heightCm) : undefined,
        quantity: qty,
      }];
      hasData = true;
    }
    if (originPostcode && destinationCountryCode && destinationPostcode && hasWeight) {
      quoteInput.autoFetch = true;
    }
    // Submitting the homepage box always means "start a new booking" — it's
    // never how a customer resumes one already in progress (that only
    // happens via My Account's "Continue booking" or an emailed quote's
    // resume link, neither of which goes through here). Without this, a
    // still-UNFINISHED order left over from an earlier, unrelated visit
    // (abandoned before payment) silently carried forward — Quote.jsx's
    // "is there an order still in progress" check only looks at its
    // status, not whether it has anything to do with what's being entered
    // now — so Details.jsx ended up pre-filling yesterday's saved sender/
    // receiver addresses underneath today's completely different quote.
    const patch = { selectedQuote: null, order: null };
    if (hasData) patch.quoteInput = quoteInput;
    setBooking(patch);
    // "Book pickup" (weight not known yet) has nothing to quote — Details.jsx
    // already renders straight off quoteInput.pricingPending with no
    // selectedQuote needed (see its own early-return check), so skip the
    // Book page entirely instead of landing there with the same "Book
    // pickup" button still waiting to be clicked a second time.
    navigate(weightPreset === 'Not sure' ? '/details' : '/quote');
  }

  function handleTrack(e) {
    e.preventDefault();
    navigate(trackId ? `/track?id=${encodeURIComponent(trackId)}` : '/track');
  }

  return (
    <div>
      <div className={`modal-overlay ${showComingSoon ? 'open' : ''}`} onClick={() => setShowComingSoon(false)}>
        {showComingSoon && (
          <div className="modal-box" style={{ maxWidth: 420, textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button onClick={() => setShowComingSoon(false)} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
            </div>
            <div style={{ fontSize: 40, marginBottom: 8 }}>🚧</div>
            <h3 style={{ marginBottom: 8 }}>Coming soon</h3>
            <p style={{ fontSize: 13.5, color: 'var(--slate)', marginBottom: 20 }}>
              We're putting the finishing touches on Comonn Courier. Check back shortly!
            </p>
            <button className="btn btn-primary block" onClick={() => setShowComingSoon(false)}>Got it</button>
          </div>
        )}
      </div>

      <div className={`modal-overlay ${openNews ? 'open' : ''}`} onClick={() => setOpenNews(null)}>
        {openNews && (
          <div className="modal-box" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <span className="pill pill-navy tag">{openNews[0]}</span>
              <button onClick={() => setOpenNews(null)} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
            </div>
            <h3 style={{ marginTop: 14, marginBottom: 12 }}>{openNews[1]}</h3>
            <p style={{ fontSize: 13.5, color: 'var(--slate)', lineHeight: 1.6 }}>{openNews[3]}</p>
          </div>
        )}
      </div>

      <div className={`modal-overlay ${showPriceBeat ? 'open' : ''}`} onClick={() => setShowPriceBeat(false)}>
        {showPriceBeat && (
          <div className="modal-box" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header-row" style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button onClick={() => setShowPriceBeat(false)} style={{ background: 'var(--paper)', border: 'none', width: 36, height: 36, borderRadius: '50%', fontSize: 13, color: 'var(--slate)', cursor: 'pointer', flex: 'none' }}>✕</button>
            </div>
            <h3 style={{ marginBottom: 12 }}>Price beat guarantee</h3>
            <p style={{ fontSize: 13.5, color: 'var(--slate)', lineHeight: 1.6 }}>
              Found a genuinely cheaper, like-for-like quote from another courier for the same origin, destination, and service level? Share that quote with our team before you book, and we'll beat it by 5% — no negotiation needed. The comparison has to be apples-to-apples: same route, same weight bracket, and the same transit speed (Economy vs. Express), so a quote for a different service tier or a heavily discounted first-time offer won't qualify. Once we've verified it, the discount is applied directly to your quote at checkout.
            </p>
          </div>
        )}
      </div>

      <BookingConfirmedToast />
      <BackToTop targetRef={hiwSectionRef} />
      <div className="hero">
        <div className="hero-row">
          <div className="hero-copy">
            <h1>Connecting <span className="hl">Indian</span> roots.</h1>
            <WorldOpsMap />
          </div>

          <form
            ref={bookingFormRef}
            noValidate
            className={`card instant-booking-form ${showValidation ? 'validate-shown' : ''}`}
            style={{ overflow: 'hidden' }}
            onSubmit={goToBook}
          >
            <div className="ib-body" style={{ padding: 26 }}>
              <div className="ib-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
                <h3 style={{ fontSize: 17, whiteSpace: 'nowrap' }}>Instant Booking</h3>
              </div>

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

              <div className="route-line" />

              <div className="field ib-destination-field" style={{ marginBottom: 14, position: 'relative' }}>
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
                      // Clicking a suggestion also blurs this input first
                      // (focus moves to the button before its onClick
                      // fires) — harmless for every country but Ireland,
                      // since pickDestinationSuggestion re-sets the postcode
                      // right after this runs. The ref guard skips this
                      // cleanup for that explicit pick (see
                      // pickDestinationSuggestion's own comment); it still
                      // runs when the customer clicks away WITHOUT picking:
                      // an unconfirmed raw postcode otherwise sat in the
                      // field looking "selected" even though
                      // destinationPicked was never actually set.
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
                        // Without this, clicking a suggestion blurs the
                        // input first (focus moves to this button before
                        // the click fires) — the blur handler's "clear if
                        // nothing was picked yet" cleanup then unmounts
                        // this whole list before the click ever lands,
                        // leaving the field blank instead of filled in.
                        // preventDefault on mousedown keeps focus on the
                        // input, so blur never fires for this click at all.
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

              <div className="field" style={{ marginBottom: 6 }}>
                <label>Item 1</label>
                <div className="item-row equal">
                  <select className="select"><option>Box</option><option>Pallet</option><option>Document</option><option>Envelope</option></select>
                  <select required className="select" value={weightPreset} onChange={(e) => setWeightPreset(e.target.value)}>
                    <option disabled value="">Weight (kg)</option>
                    {WEIGHT_OPTIONS.map((w) => <option key={w} value={w}>{w === 'Not sure' ? 'Not sure, book pickup' : w}</option>)}
                  </select>
                  <div className="qty-stepper">
                    <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))}>–</button>
                    <div className="val"><span className="qty-tag">Qty</span><span className="qty-num">{String(qty).padStart(2, '0')}</span></div>
                    <button type="button" onClick={() => setQty((q) => q + 1)}>+</button>
                  </div>
                </div>

                {weightPreset === 'Not sure' ? (
                  <div className="ib-add-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
                    <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>
                      We'll weigh and measure this at pickup, then collect payment.
                    </p>
                    <a href="#" style={{ fontSize: 13, fontWeight: 700, color: 'var(--cobalt)', whiteSpace: 'nowrap' }} onClick={goToBook}>+ Add Item</a>
                  </div>
                ) : (
                  <>
                    {!showDims && maxDimsHint(weightPreset) && (
                      <p style={{ fontSize: 12, color: 'var(--slate-light)', marginTop: 8 }}>
                        Max allowed dimensions for this weight: {maxDimsHint(weightPreset)}
                      </p>
                    )}
                    {showDims ? (
                      <>
                        <div className="item-row equal dims-row" style={{ marginTop: 8 }}>
                          <div>
                            <div className="lbl" style={{ marginBottom: 4 }}>Length (cm)</div>
                            <input className="input" type="number" min="1" value={lengthCm} onChange={(e) => setLengthCm(e.target.value)} />
                          </div>
                          <div>
                            <div className="lbl" style={{ marginBottom: 4 }}>Width (cm)</div>
                            <input className="input" type="number" min="1" value={widthCm} onChange={(e) => setWidthCm(e.target.value)} />
                          </div>
                          <div>
                            <div className="lbl" style={{ marginBottom: 4 }}>Height (cm)</div>
                            <input className="input" type="number" min="1" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} />
                          </div>
                        </div>
                        {(() => {
                          const note = volumetricWeightNote({ showDims, weightPreset, lengthCm, widthCm, heightCm });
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
                              // Collapses the box only — keeps the already-
                              // entered values so they're still carried into
                              // the quote request on submit (same reasoning
                              // as Quote.jsx's own "Hide dimensions" handler).
                              setShowDims(false);
                            }}>Hide dimensions</a>)
                          </p>
                          <a href="#" style={{ fontSize: 13, fontWeight: 700, color: 'var(--cobalt)', whiteSpace: 'nowrap' }} onClick={goToBook}>+ Add Item</a>
                        </div>
                      </>
                    ) : (
                      <div className="ib-add-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
                        <p style={{ fontSize: 12.5, color: 'var(--slate)' }}>
                          (<a href="#" style={{ color: 'var(--cobalt)', fontWeight: 700 }} onClick={(e) => { e.preventDefault(); setShowDims(true); }}>Click here</a>, if dimensions are known)
                        </p>
                        <a href="#" style={{ fontSize: 13, fontWeight: 700, color: 'var(--cobalt)', whiteSpace: 'nowrap' }} onClick={goToBook}>+ Add Item</a>
                      </div>
                    )}
                  </>
                )}
              </div>

              {error && <div className="error-text" style={{ marginTop: 14 }}>{error}</div>}

              <button className="btn btn-primary block ib-submit" style={{ marginTop: 18, padding: 13 }}>{weightPreset === 'Not sure' ? 'Book pickup →' : 'Get Instant Quote'}</button>
              <p className="ib-enquiries" style={{ textAlign: 'center', fontSize: 12, color: 'var(--slate-light)', marginTop: 12 }}>📞 Enquiries: +91 91080 38783 (24/7)</p>
            </div>
          </form>
        </div>
      </div>

      <div className="banner-strip">
        <div className="banner-grid">
          <div className="banner-card accent-cobalt">
            <h4>Track your order</h4>
            <p>Punch in your order ID for live status, ETA and delivery proof.</p>
            <form className="track-inline" onSubmit={handleTrack}>
              <input placeholder="Enter Order ID" inputMode="numeric" value={trackId} onChange={(e) => setTrackId(e.target.value.replace(/\D/g, ''))} />
              <button className="btn btn-primary btn-sm">Track</button>
            </form>
          </div>
          <div className="banner-card accent-coral">
            <h4>Price beat guaranteed</h4>
            <p>Found a better rate elsewhere for the same service? Show us and we'll beat it by 5%.</p>
            <button className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start', background: 'transparent', color: '#fff', borderColor: 'rgba(255,255,255,.4)' }} onClick={() => setShowPriceBeat(true)}>
              Learn more
            </button>
          </div>
        </div>
      </div>

      <div className="section" ref={hiwSectionRef}>
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 36 }}>
          <h2 className="h-lg">How it works</h2>
        </div>
        <div className="wrap steps-row">
          {HIW_STEPS.map(([n, title, body], i) => (
            <Fragment key={n}>
              <div className="hiw-card"><div className="hiw-num">{n}</div><h4>{title}</h4><p>{body}</p></div>
              {i < HIW_STEPS.length - 1 && <div className="hiw-arrow"><ArrowIcon /></div>}
            </Fragment>
          ))}
        </div>
      </div>

      <div className="section" style={{ background: '#fff', paddingTop: 48, paddingBottom: 48 }}>
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 26 }}>
          <h2 className="h-md country-heading-desktop">Countries we're servicing</h2>
          <button
            type="button"
            className="country-toggle-mobile"
            onClick={() => setCountriesExpanded((v) => !v)}
            aria-expanded={countriesExpanded}
          >
            <span>{COUNTRIES.length} countries we serve</span>
            <span className="caret">{countriesExpanded ? '▲' : '▼'}</span>
          </button>
        </div>
        <div className={`wrap country-row ${countriesExpanded ? '' : 'country-row-collapsible'}`}>
          {COUNTRIES.map(({ name, code }) => (
            <div className="country-card" key={name}>
              <div className="flag-img"><CountryFlag code={code} width="100%" height="100%" /></div>
              <span>{name}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="section">
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 36 }}>
          <h2 className="h-lg">What we ship</h2>
          <p className="lead" style={{ marginTop: 8 }}>Whatever you need to send, we've got a lane for it.</p>
        </div>
        <div className="wrap grid-3">
          {SHIP_CATEGORIES.map(({ tag, bg, accent, title, desc, items }) => (
            <div className="card ship-card" key={title} style={{ '--ship-accent': accent }}>
              <span className="ship-desc-pill" style={{ color: accent, background: bg }}>{tag}</span>
              <h4>{title}</h4>
              <p className="ship-desc">{desc}</p>
              <div className="ship-chips">{items.map((it) => <span className="ship-chip" key={it}>{it}</span>)}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="section" style={{ background: '#fff' }}>
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 32 }}>
          <h2 className="h-lg">News &amp; updates</h2>
        </div>
        <div className="wrap grid-5">
          {NEWS.map((item) => {
            const [tag, title, body] = item;
            return (
              <div className="card news-card" key={title}>
                <span className="pill pill-navy tag">{tag}</span>
                <h4>{title}</h4>
                <p>{body}</p>
                <a className="more" href="#" onClick={(e) => { e.preventDefault(); setOpenNews(item); }}>Read more →</a>
              </div>
            );
          })}
        </div>
      </div>

      <div className="section">
        <div className="wrap" style={{ textAlign: 'center', marginBottom: 32 }}>
          <h2 className="h-lg">Frequently asked questions</h2>
          <p className="lead" style={{ marginTop: 8 }}>Everything you need to know about shipping and storage with us.</p>
        </div>
        <div className="wrap faq-list">
          {FAQS.map(([q, a]) => <FaqItem key={q} question={q} answer={a} />)}
        </div>
        <FaqJsonLd faqs={FAQS} />
      </div>
    </div>
  );
}
