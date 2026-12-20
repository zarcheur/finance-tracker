import assert from "node:assert/strict";
import test from "node:test";

test("Locked capture encrypts only unassigned expenses and cannot sync or read wallets", async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key), setItem: (key,value) => store.set(key,value),
    removeItem: key => store.delete(key),
  };
  const pair = await crypto.subtle.generateKey({name:"ECDH", namedCurve:"P-256"},true,["deriveBits"]);
  const point = Buffer.from(await crypto.subtle.exportKey("raw",pair.publicKey)).toString("base64");
  const lock = {session:"abc",now:1,expires:300,remembered:1000};
  const page = {dataset:{offline:JSON.stringify({scope:"alice",point})}};
  globalThis.document = {querySelector: selector => selector === "#settings-lock" ? {dataset:lock} : page};
  const signed = await import("../app/static/js/offline-key.js?signed");
  signed.rememberWallets([{id:5,icon:"🍎",name:"Cash"}]);
  assert.equal(signed.captureReady(),false);
  signed.setCapture(Date.now()+60000);
  signed.disableOffline();
  globalThis.document.querySelector = () => null;
  const locked = await import("../app/static/js/offline-key.js?locked");
  assert.equal(locked.enabled(),false);
  assert.equal(locked.captureOnly(),true);
  assert.deepEqual(locked.cachedWallets(),[]);
  const expense = {type:"expense",description:"Private lunch",wallet_id:null,amount_centavos:2300};
  const save = item => locked.seal({items:[item]},"transactions","operation");
  assert.ok((await save(expense)).ciphertext);
  await assert.rejects(save({...expense,type:"income"}));
  await assert.rejects(save({...expense,wallet_id:5}));
  await assert.rejects(locked.seal({},"movements","operation"));
  assert.throws(()=>locked.setCapture(Date.now()+1000));
  locked.disableOffline(true);
  assert.equal(locked.captureOnly(),false);
  await assert.rejects(save(expense));
});
