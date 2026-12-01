import { isPushServiceEndpoint, rawPayload, sendPushNotification } from "@mmmike/web-push/send";
import type { Env } from "./types";

export interface PushSubscriptionData {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export { isPushServiceEndpoint };

export function hasVapidConfig(env: Env): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);
}

export async function sendWebPush(
  env: Env,
  subscription: PushSubscriptionData,
  title: string,
  body: string,
  url: string
): Promise<boolean> {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) {
    return false;
  }
  if (!isPushServiceEndpoint(subscription.endpoint)) {
    return false;
  }
  const payload = rawPayload(
    JSON.stringify({
      title,
      body,
      icon: "./icon.svg",
      badge: "./icon.svg",
      tag: "price-radar",
      data: { url },
    })
  );
  return sendPushNotification(
    subscription,
    payload,
    {
      publicKey: env.VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY,
      subject: env.VAPID_SUBJECT,
    },
    { ttl: 86400 }
  );
}
