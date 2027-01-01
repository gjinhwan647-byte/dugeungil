/* Dugeungil FCM worker. No chat content, account credential, or offline cache. */
self.addEventListener('notificationclick',event=>{
 const n=event.notification;
 if(!n?.data?.dgOpen&&!['dugeungil-message','dugeungil-test'].includes(n?.tag))return;
 event.stopImmediatePropagation();n.close();
 event.waitUntil((async()=>{
  const target=new URL('?open=chat',self.registration.scope);
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const candidate=windows.find(w=>{const u=new URL(w.url);return u.origin===target.origin&&u.pathname.startsWith(new URL(self.registration.scope).pathname);});
  if(candidate){await candidate.focus();candidate.postMessage({type:'dugeungil-open-chat'});return;}
  await self.clients.openWindow(target.href);
 })());
});
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
importScripts('https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js','https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js');
const dgApp=firebase.initializeApp({"apiKey":"AIzaSyA9By-sxel1ts9mUEN5k38cYItHbltDJG4","authDomain":"dugeungil.firebaseapp.com","projectId":"dugeungil","databaseURL":"https://dugeungil-default-rtdb.firebaseio.com","appId":"1:1040129894301:web:57be946cd420769b5e7174","messagingSenderId":"1040129894301"},'dugeungil-push-dugeungil');
firebase.messaging(dgApp);
// FCM owns display of the generic notification payload when no window is active.
