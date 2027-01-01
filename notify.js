/* "Me prévenir" button in the running head: subscribes this browser to
   web push notifications for new critiques. */

(() => {
  const button = document.getElementById("notify-toggle");
  const label = button?.querySelector(".notify-toggle-label");
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone;
  if (!button) return;

  function setState(on, text) {
    button.classList.toggle("is-on", on);
    button.setAttribute("aria-pressed", String(on));
    label.textContent = text || (on ? "Abonné·e" : "Me prévenir");
    button.title = on ? "Ne plus être prévenu·e des nouvelles critiques" : "Être prévenu·e des nouvelles critiques";
  }

  function flash(text) {
    const previous = label.textContent;
    label.textContent = text;
    setTimeout(() => { label.textContent = previous; }, 3200);
  }

  function keyBytes(base64) {
    const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
  }

  async function currentSubscription() {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return registration ? registration.pushManager.getSubscription() : null;
  }

  async function subscribe() {
    const keyResponse = await fetch("/api/push/key");
    if (!keyResponse.ok) return flash("Indisponible");
    const { publicKey } = await keyResponse.json();
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return flash(permission === "denied" ? "Bloqué" : "Annulé");
    const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    const response = await fetch("/api/push/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(subscription) });
    if (!response.ok) { await subscription.unsubscribe(); return flash("Échec"); }
    setState(true);
  }

  async function unsubscribe(subscription) {
    await fetch("/api/push/unsubscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: subscription.endpoint }) });
    await subscription.unsubscribe();
    setState(false);
  }

  button.hidden = false;
  setState(false);

  button.addEventListener("click", async () => {
    if (!supported) {
      if (isIos && !standalone) alert("Sur iPhone et iPad, ajoutez d’abord my-cinematek à l’écran d’accueil (Partager → Sur l’écran d’accueil), puis ouvrez-le depuis l’icône pour activer les notifications.");
      else alert("Ce navigateur ne permet pas les notifications.");
      return;
    }
    button.disabled = true;
    try {
      const subscription = await currentSubscription();
      if (subscription) await unsubscribe(subscription);
      else await subscribe();
    } catch (_) {
      flash("Échec");
    } finally {
      button.disabled = false;
    }
  });

  if (supported) currentSubscription().then((subscription) => setState(Boolean(subscription))).catch(() => {});
})();
