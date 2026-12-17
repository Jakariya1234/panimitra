import { getStore } from '@netlify/blobs';
import webpush from 'web-push';
import { makeApp } from '../lib/app.js';

const push = {
  generate: () => webpush.generateVAPIDKeys(),
  send: (sub, v) => webpush.sendNotification(sub, '', { TTL: 3600, urgency: 'high',
    vapidDetails: { subject: process.env.URL || 'https://eluru-pani.netlify.app', publicKey: v.publicKey, privateKey: v.privateKey } }),
};

export default req => makeApp({ store: getStore('panimitra'), adminPin: process.env.ADMIN_PIN, push })(req);
export const config = { path: '/api' };
