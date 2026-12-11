// Contrôles partagés par le Worker (à l'inscription) et par le script d'envoi (juste avant d'écrire à un abonné).
// Le dépôt est public et n'importe qui peut appeler l'API d'inscription : sans ce filtre, un inconnu pourrait
// faire envoyer des requêtes à l'adresse de son choix depuis GitHub Actions.

// Les seuls services de notification que les navigateurs utilisent réellement :
// Chrome, Edge, Brave, Opera et Samsung Internet (Google), Firefox (Mozilla), Safari (Apple), Edge (Microsoft).
const HOTES_PUSH = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
const SUFFIXES_PUSH = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

// Une application installée = un canal. Chaque appareil n'est abonné qu'aux notifications de son application.
export const CANAUX = ["tortue", "expression"];
export const canalValide = (valeur) => CANAUX.includes(valeur);

const BASE64_URL = /^[A-Za-z0-9_-]+$/;

export function hotePushAutorise(valeur) {
  let url;
  try {
    url = new URL(valeur);
  } catch (erreur) {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const hote = url.hostname.toLowerCase();
  return HOTES_PUSH.includes(hote) || SUFFIXES_PUSH.some((suffixe) => hote.endsWith(suffixe));
}

// Renvoie l'abonnement « propre » (rien d'autre que l'adresse et les deux clés), ou null s'il est invalide.
export function normaliserAbonnement(brut) {
  if (!brut || typeof brut !== "object") return null;
  const { endpoint, keys } = brut;
  if (typeof endpoint !== "string" || endpoint.length > 700 || !hotePushAutorise(endpoint)) return null;
  if (!keys || typeof keys.p256dh !== "string" || typeof keys.auth !== "string") return null;
  // p256dh : un point P-256 non compressé (65 octets, soit 87 caractères en base64 URL).
  if (!BASE64_URL.test(keys.p256dh) || keys.p256dh.length !== 87) return null;
  // auth : 16 octets, soit 22 caractères.
  if (!BASE64_URL.test(keys.auth) || keys.auth.length < 22 || keys.auth.length > 24) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}
