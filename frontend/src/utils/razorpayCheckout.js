// Shared by every page that opens a Razorpay checkout (box reserve, box
// renew) — the SDK boilerplate (constructor shape, payment.failed wiring,
// modal dismiss wiring) is identical everywhere; only which API calls
// surround it (create order, confirm payment) differ per flow, so those
// stay with the caller.
//
// checkout.js is no longer loaded eagerly in index.html (it used to run on
// every single page, including ones with no payment flow at all, adding a
// blocking external script fetch + a ~2s iframe preconnect to every page
// load). Instead each payment-capable page calls loadRazorpayScript() in a
// mount-time effect so it's ready in the background by the time the user
// actually clicks pay; razorpayAvailable() still just reflects whether that
// load has finished.
let razorpayScriptPromise = null;

export function loadRazorpayScript() {
  if (window.Razorpay) return Promise.resolve();
  if (razorpayScriptPromise) return razorpayScriptPromise;
  razorpayScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = resolve;
    script.onerror = () => {
      razorpayScriptPromise = null;
      reject(new Error('Failed to load Razorpay checkout script'));
    };
    document.body.appendChild(script);
  });
  return razorpayScriptPromise;
}

export function razorpayAvailable() {
  return Boolean(window.Razorpay);
}

export function openRazorpayCheckout({ keyId, providerOrderId, description, name = 'Comonn', onSuccess, onFailure, onDismiss }) {
  const rzp = new window.Razorpay({
    key: keyId,
    order_id: providerOrderId,
    name,
    description,
    handler: onSuccess,
    modal: { ondismiss: onDismiss },
    theme: { color: '#0f172a' },
  });
  rzp.on('payment.failed', onFailure);
  rzp.open();
}
