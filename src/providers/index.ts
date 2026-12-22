
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CLINZY NUMBERS</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#090909;color:#fff;font-family:Arial,sans-serif}
header{padding:22px;background:#151515;border-bottom:1px solid #292929}
.brand{color:#ff3030;font-size:25px;font-weight:900;letter-spacing:2px}
header p,.muted{color:#999;font-size:13px}
main{max-width:950px;margin:auto;padding:20px}
.welcome{font-size:23px;font-weight:bold;margin:15px 0 5px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-top:24px}
.card{background:#151515;border:1px solid #292929;border-radius:13px;padding:19px}
.card h3{margin:0 0 12px;color:#ff4545;font-size:15px}
.value{font-size:24px;font-weight:bold}
button{background:#ed2929;color:white;border:0;padding:13px 17px;border-radius:8px;font-weight:bold;cursor:pointer}
button.secondary{background:#292929}
button:disabled{opacity:.5;cursor:not-allowed}
input,select{width:100%;padding:13px;background:#090909;color:white;border:1px solid #444;border-radius:8px;margin:8px 0}
.section{margin-top:25px}
.notice{padding:14px;background:#211616;border:1px solid #592626;border-radius:9px;color:#ffb1b1;font-size:13px;line-height:1.6}
.status{margin-top:10px;font-size:13px;color:#aaa;line-height:1.5}
.result{white-space:pre-wrap;overflow-wrap:anywhere;max-height:350px;overflow:auto;background:#090909;padding:12px;border-radius:8px;color:#ddd;font-size:12px}
footer{text-align:center;padding:30px;color:#666;font-size:12px}
.auth{max-width:430px;margin:35px auto}
.auth button{width:100%;margin-top:10px}
.hidden{display:none!important}
.price{font-size:26px;font-weight:bold;margin:12px 0;color:#fff}
.small{font-size:12px;color:#999;line-height:1.5}
</style>
</head>
<body>

<header>
 <div class="brand">CLINZY NUMBERS</div>
 <p>PRIVATE NUMBERS. PRIVATE MESSAGES.</p>
</header>

<main>
<section id="loginPanel" class="auth card hidden">
 <h3>WELCOME BACK</h3>
 <p class="muted">Sign in to your CLINZY account.</p>
 <input id="emailInput" type="email" placeholder="Email address">
 <input id="passwordInput" type="password" placeholder="Password">
 <button id="loginButton">SIGN IN</button>
 <button id="registerButton" class="secondary">CREATE ACCOUNT</button>
 <button id="resetButton" class="secondary">FORGOT PASSWORD</button>
 <p class="status" id="authStatus"></p>
</section>

<section id="dashboard" class="hidden">
 <div class="welcome">Welcome to CLINZY</div>
 <div class="muted" id="email">Checking account...</div>

 <div class="grid">
  <div class="card">
   <h3>NAIRA BALANCE</h3>
   <div class="value" id="walletBalance">₦0.00</div>
   <p class="muted" id="walletStatus">Loading wallet...</p>
   <button class="secondary" id="refreshWallet">REFRESH BALANCE</button>
  </div>
  <div class="card">
   <h3>ACTIVE NUMBERS</h3>
   <div class="value">0</div>
   <p class="muted">Your rented numbers</p>
  </div>
  <div class="card">
   <h3>RECEIVED SMS</h3>
   <div class="value">0</div>
   <p class="muted">Your incoming messages</p>
  </div>
 </div>

 <div class="section card">
  <h3>FUND YOUR WALLET</h3>
  <p class="muted">Add money securely to your CLINZY wallet using Paystack.</p>
  <button id="addFundsButton">ADD FUNDS</button>
 </div>

 <div class="section card">
  <h3>WALLET TRANSACTIONS</h3>
  <p class="muted">Your latest wallet activity.</p>
  <div id="walletTransactions" class="status">Loading transactions...</div>
 </div>

 <section id="depositPage" class="section card hidden">
  <h3>ADD MONEY TO WALLET</h3>
  <p class="muted">Enter the amount you want to deposit.</p>
  <label for="depositAmount">Deposit amount (₦)</label>
  <input id="depositAmount" type="number" min="100" max="1000000" step="100" placeholder="Enter amount">

  <div class="notice">
   You will be redirected to secure Paystack Checkout to complete your payment. Available payment methods will be shown there.
   <br><br>
   Minimum deposit: ₦100. Maximum deposit: ₦1,000,000.
  </div>

  <button id="continuePayment" style="width:100%;margin-top:15px">CONTINUE TO PAYSTACK</button>
  <button id="backToDashboard" class="secondary" style="width:100%;margin-top:10px">BACK TO DASHBOARD</button>
  <p id="paymentStatus" class="status"></p>
 </section>

 <div class="section card">
  <h3>RENT A PRIVATE NUMBER</h3>
  <p class="muted">Choose an available SMSPool rental product.</p>
  <label for="country">Choose country / provider</label>
  <select id="country" disabled>
   <option value="">Loading rental products...</option>
  </select>
  <p id="countryStatus" class="status">Waiting for catalogue...</p>

  <label for="duration">Rental duration</label>
  <select id="duration" disabled>
   <option value="">Select a country first</option>
  </select>

  <div class="card" style="margin-top:15px;background:#101010">
   <p class="muted">PROVIDER RENTAL PRICE</p>
   <div class="price" id="rentalPrice">—</div>
   <p class="small" id="priceDescription">Select a rental product and duration.</p>
  </div>

  <div class="notice" style="margin-top:15px">
   Normal customer purchases are not enabled yet. The test button below is for an administrator test purchase only.
  </div>

  <button id="rentButton" disabled style="width:100%;margin-top:15px">RENT NUMBER — COMING SOON</button>
  <p id="rentalStatus" class="status"></p>

  <button id="testRentButton" style="width:100%;margin-top:10px">
   BUY MY TEST NUMBER — 1 DAY
  </button>
  <p id="testRentStatus" class="status"></p>
 </div>

 <div class="section card">
  <h3>ADMIN – SMSPOOL CATALOGUE</h3>
  <p class="muted">Administrator provider test. These checks do not purchase anything.</p>
  <button id="testProvider" style="width:100%">CHECK RENTAL PRODUCTS</button>
  <button id="checkStock" class="secondary" style="width:100%;margin-top:10px">CHECK LIVE STOCK</button>
  <p class="status" id="providerStatus"></p>
  <pre id="providerResult" class="result"></pre>
 </div>

 <div class="section card">
  <h3>MY NUMBERS</h3>
  <p class="muted">Your rented numbers will appear here.</p>
  <div class="notice">No active numbers yet.</div>
 </div>

 <div class="section card">
  <h3>INCOMING SMS</h3>
  <p class="muted">Messages received by your rented numbers will appear here.</p>
  <div class="notice">Your SMS inbox is waiting for provider integration.</div>
 </div>

 <div class="section">
  <button class="secondary" id="logout">SIGN OUT</button>
  <p class="status" id="logoutStatus"></p>
 </div>
</section>
</main>

<footer>CLINZY TELECOM © 2026</footer>

<script type="module">
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";

import {
 getAuth,
 onAuthStateChanged,
 signInWithEmailAndPassword,
 createUserWithEmailAndPassword,
 sendPasswordResetEmail,
 signOut
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";

const firebaseConfig = {
 apiKey: "AIzaSyB3fR6AZNcir7gFW1MotvgUo-_p-wp2feo",
 authDomain: "clinzy-numbers.firebaseapp.com",
 projectId: "clinzy-numbers",
 storageBucket: "clinzy-numbers.firebasestorage.app",
 messagingSenderId: "127262932286",
 appId: "1:127262932286:web:62002e9c93a577c857406f",
 measurementId: "G-1MN221Q0P1"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const $ = id => document.getElementById(id);
const API = "https://clinzy-api.onrender.com";

let rentalProducts = [];
let callbackHandled = false;
let testPurchaseInProgress = false;

$("loginButton").addEventListener("click", async () => {
 const email = $("emailInput").value.trim();
 const password = $("passwordInput").value;

 if (!email || !password) {
  $("authStatus").textContent = "Enter your email and password.";
  return;
 }

 try {
  $("authStatus").textContent = "Signing in...";
  await signInWithEmailAndPassword(auth, email, password);
  $("authStatus").textContent = "";
 } catch(error) {
  $("authStatus").textContent = error.message;
 }
});

$("registerButton").addEventListener("click", async () => {
 const email = $("emailInput").value.trim();
 const password = $("passwordInput").value;

 if (!email || !password) {
  $("authStatus").textContent = "Enter an email and password.";
  return;
 }

 try {
  $("authStatus").textContent = "Creating account...";
  await createUserWithEmailAndPassword(auth, email, password);
  $("authStatus").textContent = "";
 } catch(error) {
  $("authStatus").textContent = error.message;
 }
});

$("resetButton").addEventListener("click", async () => {
 const email = $("emailInput").value.trim();

 if (!email) {
  $("authStatus").textContent = "Enter your email address first.";
  return;
 }

 try {
  await sendPasswordResetEmail(auth, email);
  $("authStatus").textContent = "Password reset email sent.";
 } catch(error) {
  $("authStatus").textContent = error.message;
 }
});

function clearRentalSelection() {
 $("duration").innerHTML = '<option value="">Select duration</option>';
 $("duration").disabled = true;
 $("rentalPrice").textContent = "—";
 $("priceDescription").textContent = "Select a rental product and duration.";
}

function populateRentalProducts(products) {
 rentalProducts = products;

 $("country").innerHTML = '<option value="">Select a country</option>';

 products.forEach(product => {
  const option = document.createElement("option");
  option.value = String(product.ID);
  option.textContent = product.tag || product.name;
  $("country").appendChild(option);
 });

 $("country").disabled = products.length === 0;
 $("countryStatus").textContent = products.length + " rental products available in the catalogue.";

 clearRentalSelection();
}

async function getHeaders(user) {
 const token = await user.getIdToken();
 return {
  Authorization: "Bearer " + token,
  Accept: "application/json",
  "Content-Type": "application/json"
 };
}

async function loadWallet(user) {
 $("walletBalance").textContent = "Loading...";
 $("walletStatus").textContent = "Connecting to wallet...";
 $("walletTransactions").textContent = "Loading transactions...";

 try {
  const headers = await getHeaders(user);

  const response = await fetch(API + "/v1/wallet", {headers});
  const data = await response.json();

  if (!response.ok) throw new Error(data.error || "Wallet request failed.");

  const balanceNaira = Number(data.balanceNaira);

  if (!Number.isFinite(balanceNaira)) {
   throw new Error("Invalid wallet balance received.");
  }

  $("walletBalance").textContent = "₦" + balanceNaira.toLocaleString("en-NG", {
   minimumFractionDigits: 2,
   maximumFractionDigits: 2
  });

  $("walletStatus").textContent = "Wallet balance updated.";

  const historyResponse = await fetch(API + "/v1/wallet/transactions", {headers});
  const history = await historyResponse.json();

  if (!historyResponse.ok) {
   throw new Error(history.error || "Could not load transaction history.");
  }

  $("walletTransactions").replaceChildren();

  if (!Array.isArray(history.transactions) || history.transactions.length === 0) {
   $("walletTransactions").textContent = "No wallet transactions yet.";
   return;
  }

  history.transactions.forEach(item => {
   const entry = document.createElement("div");
   entry.className = "method";

   const amount = Number(item.amountKobo || 0) / 100;

   entry.textContent =
    (item.type || "Transaction") +
    " · ₦" + amount.toLocaleString("en-NG", {
     minimumFractionDigits:2,
     maximumFractionDigits:2
    }) +
    " · " + (item.status || "Unknown");

   $("walletTransactions").appendChild(entry);
  });

 } catch(error) {
  $("walletBalance").textContent = "Unavailable";
  $("walletStatus").textContent = error.message;
  $("walletTransactions").textContent = "Transaction history unavailable.";
 }
}

async function loadRentalProducts(user) {
 $("country").disabled = true;
 $("country").innerHTML = '<option value="">Loading rental products...</option>';
 $("countryStatus").textContent = "Connecting to CLINZY rental catalogue...";

 try {
  const headers = await getHeaders(user);

  const response = await fetch(API + "/v1/rentals/catalogue", {headers});
  const data = await response.json();

  if (!response.ok) {
   throw new Error(data.error || "Could not load rental catalogue.");
  }

  if (data.success !== true || !Array.isArray(data.products)) {
   throw new Error("Invalid rental catalogue response.");
  }

  populateRentalProducts(data.products);

 } catch(error) {
  $("country").innerHTML = '<option value="">Catalogue unavailable</option>';
  $("country").disabled = true;
  $("countryStatus").textContent = "Error: " + error.message;
 }
}

async function handlePaymentReturn(user) {
 if (callbackHandled) return;

 const params = new URLSearchParams(window.location.search);
 const reference = params.get("reference") || params.get("trxref");

 if (!reference) return;

 callbackHandled = true;

 $("depositPage").classList.remove("hidden");
 $("paymentStatus").textContent = "Checking your Paystack payment. Please wait...";

 try {
  const headers = await getHeaders(user);

  const response = await fetch(
   API + "/v1/payments/verify/" + encodeURIComponent(reference),
   {headers}
  );

  const data = await response.json();

  if (!response.ok) {
   throw new Error(data.error || "Payment verification failed.");
  }

  if (data.status === "success") {
   $("paymentStatus").textContent = data.alreadyCredited
    ? "This payment was already added to your wallet."
    : "Payment successful. Your wallet has been credited.";

   await loadWallet(user);

  } else {
   $("paymentStatus").textContent =
    "Payment status: " + (data.status || "pending") +
    ". Your wallet has not been credited.";
  }

 } catch(error) {
  $("paymentStatus").textContent =
   "We could not confirm the payment yet: " + error.message +
   ". You can refresh your wallet after verification.";

 } finally {
  window.history.replaceState({}, document.title, window.location.pathname);
 }
}

$("country").addEventListener("change", () => {
 clearRentalSelection();

 const product = rentalProducts.find(
  item => String(item.ID) === $("country").value
 );

 if (!product || !product.pricing) return;

 const durations = Object.keys(product.pricing)
  .filter(days => Number.isFinite(Number(days)))
  .sort((a,b) => Number(a) - Number(b));

 $("duration").innerHTML = '<option value="">Select duration</option>';

 durations.forEach(days => {
  const option = document.createElement("option");
  option.value = days;
  option.textContent = days + (Number(days) === 1 ? " day" : " days");
  $("duration").appendChild(option);
 });

 $("duration").disabled = durations.length === 0;

 if (!durations.length) {
  $("priceDescription").textContent = "No rental durations are listed for this product.";
 }
});

$("duration").addEventListener("change", () => {
 const product = rentalProducts.find(
  item => String(item.ID) === $("country").value
 );

 if (!product || !$("duration").value) {
  clearRentalSelection();
  return;
 }

 const price = product.pricing[$("duration").value];

 if (price === undefined || !Number.isFinite(Number(price))) {
  $("rentalPrice").textContent = "Unavailable";
  $("priceDescription").textContent = "No price returned for this duration.";
  return;
 }

 $("rentalPrice").textContent = "$" + Number(price).toFixed(2) + " USD";

 $("priceDescription").textContent =
  (product.tag || product.name) +
  " · " + $("duration").value +
  " days · SMSPool catalogue price.";
});

$("addFundsButton").addEventListener("click", () => {
 $("depositPage").classList.remove("hidden");
 $("depositPage").scrollIntoView({behavior:"smooth",block:"start"});
 $("paymentStatus").textContent = "";
});

$("backToDashboard").addEventListener("click", () => {
 $("depositPage").classList.add("hidden");
 $("addFundsButton").scrollIntoView({behavior:"smooth"});
});

$("continuePayment").addEventListener("click", async () => {
 const amount = Number($("depositAmount").value);
 const status = $("paymentStatus");
 const button = $("continuePayment");
 const user = auth.currentUser;

 if (!user) {
  status.textContent = "Please sign in again.";
  return;
 }

 if (!Number.isSafeInteger(amount) || amount < 100 || amount > 1000000) {
  status.textContent = "Enter an amount between ₦100 and ₦1,000,000.";
  return;
 }

 button.disabled = true;
 status.textContent = "Connecting securely to Paystack...";

 try {
  const headers = await getHeaders(user);

  const response = await fetch(API + "/v1/payments/initialize", {
   method: "POST",
   headers,
   body: JSON.stringify({amountNaira: amount})
  });

  const data = await response.json();

  if (!response.ok || !data.ok || !data.authorizationUrl) {
   throw new Error(data.error || "Could not initialize payment.");
  }

  status.textContent = "Opening secure Paystack checkout...";

  window.location.assign(data.authorizationUrl);

 } catch(error) {
  status.textContent = "Payment could not start: " + error.message;
  button.disabled = false;
 }
});

onAuthStateChanged(auth, async user => {
 if (user) {
  $("loginPanel").classList.add("hidden");
  $("dashboard").classList.remove("hidden");
  $("email").textContent = user.email || "Signed in";

  await Promise.all([
   loadRentalProducts(user),
   loadWallet(user)
  ]);

  await handlePaymentReturn(user);

 } else {
  $("dashboard").classList.add("hidden");
  $("depositPage").classList.add("hidden");
  $("loginPanel").classList.remove("hidden");

  $("walletBalance").textContent = "₦0.00";
  $("walletStatus").textContent = "Sign in to view your wallet.";
  $("walletTransactions").textContent = "Sign in to view transactions.";

  $("country").disabled = true;
  $("country").innerHTML = '<option value="">Sign in first</option>';

  clearRentalSelection();
 }
});

$("refreshWallet").addEventListener("click", () => {
 if (auth.currentUser) loadWallet(auth.currentUser);
});

$("logout").addEventListener("click", async () => {
 const button = $("logout");
 button.disabled = true;
 $("logoutStatus").textContent = "Signing out...";

 try {
  await signOut(auth);
  $("logoutStatus").textContent = "Signed out successfully.";
 } catch(error) {
  button.disabled = false;
  $("logoutStatus").textContent = "Sign-out failed: " + error.message;
 }
});

$("testProvider").addEventListener("click", async () => {
 const button = $("testProvider");
 const output = $("providerResult");
 const status = $("providerStatus");
 const user = auth.currentUser;

 if (!user) {
  status.textContent = "Please sign in first.";
  return;
 }

 button.disabled = true;
 status.textContent = "Checking SMSPool catalogue...";
 output.textContent = "";

 try {
  const headers = await getHeaders(user);

  const response = await fetch(API + "/v1/admin/provider-test/smspool", {
   headers
  });

  const data = await response.json();

  if (!response.ok) {
   throw new Error(data.error || "Catalogue request failed.");
  }

  output.textContent = JSON.stringify(data,null,2);
  status.textContent = "Catalogue response received.";

 } catch(error) {
  status.textContent = "Catalogue test failed.";
  output.textContent = error.message || "Unknown error.";

 } finally {
  button.disabled = false;
 }
});

$("checkStock").addEventListener("click", async () => {
 const button = $("checkStock");
 const output = $("providerResult");
 const status = $("providerStatus");
 const user = auth.currentUser;

 if (!user) {
  status.textContent = "Please sign in first.";
  return;
 }

 const productId = $("country").value;
 const days = $("duration").value;

 if (!productId || !days) {
  status.textContent = "Select a country/product and rental duration first.";
  return;
 }

 button.disabled = true;
 status.textContent = "Checking SMSPool stock...";
 output.textContent = "";

 try {
  const headers = await getHeaders(user);

  const url = new URL(API + "/v1/admin/provider-test/stock");
  url.searchParams.set("id",productId);
  url.searchParams.set("days",days);

  const response = await fetch(url.toString(), {headers});
  const data = await response.json();

  if (!response.ok) {
   throw new Error(data.error || "Stock check failed.");
  }

  output.textContent = JSON.stringify(data,null,2);

  status.textContent =
   "Stock response received for product " +
   productId + " (" + days + " days).";

 } catch(error) {
  status.textContent = "Stock check failed.";
  output.textContent = error.message || "Unknown error.";

 } finally {
  button.disabled = false;
 }
});

// ADMIN TEST PURCHASE: one number, one day.
$("testRentButton").addEventListener("click", async () => {
 const button = $("testRentButton");
 const status = $("testRentStatus");
 const user = auth.currentUser;

 if (!user) {
  status.textContent = "Please sign in first.";
  return;
 }

 if (testPurchaseInProgress) return;

 const confirmed = window.confirm(
  "Buy ONE test number for 1 day from SMSPool? This will charge your SMSPool supplier balance."
 );

 if (!confirmed) return;

 testPurchaseInProgress = true;
 button.disabled = true;
 status.textContent = "Ordering your test number from SMSPool. Please wait...";

 try {
  const headers = await getHeaders(user);

  const response = await fetch(API + "/v1/rentals/test-purchase", {
   method: "POST",
   headers,
   body: JSON.stringify({
    productId: "11",
    days: 1
   })
  });

  const data = await response.json();

  if (!response.ok || !data.success) {
   throw new Error(data.error || "Number purchase failed.");
  }

  status.textContent =
   "SUCCESS! Your number: " + data.phoneNumber +
   " | Rental ID: " + data.rentalId +
   " | Duration: " + data.days + " day";

 } catch(error) {
  status.textContent = "Purchase failed: " + error.message;

 } finally {
  testPurchaseInProgress = false;
  button.disabled = false;
 }
});
</script>
</body>
</html>
