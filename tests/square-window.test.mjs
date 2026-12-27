import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import test from "node:test";

const code = readFileSync(new URL("../square-extension/square-window.js", import.meta.url), "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));
function event() {
  const listeners = new Set();
  return { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn), emit: (...args) => [...listeners].forEach(fn => fn(...args)) };
}
function environment(initial = "normal", failRestore = false) {
  const connected = event(), activated = event(), bounds = event();
  let state = initial, changes = [], server;
  const runtime = { id: "test", onConnect: connected, connect() {
    const client = { onMessage: event(), onDisconnect: event() };
    server = { name: "square-window-session", sender: { id:"test", frameId:0, url:"https://wzyp.cn/merchant/my_parent/source_square", tab:{id:4,windowId:9} }, onMessage:event(), onDisconnect:event() };
    client.postMessage = value => server.onMessage.emit(value); server.postMessage = value => client.onMessage.emit(value);
    client.disconnect = () => { server.onDisconnect.emit(); client.onDisconnect.emit(); };
    server.disconnect = () => { client.onDisconnect.emit(); server.onDisconnect.emit(); };
    connected.emit(server); return client;
  } };
  const chrome = { runtime, tabs:{ onActivated:activated, get:async () => ({active:true,windowId:9}) }, windows:{ onBoundsChanged:bounds,
    get:async () => ({id:9,state}), update:async (id, value) => {
      assert.equal(id,9);
      changes.push(value.state);
      if (failRestore && value.state !== "fullscreen") throw new Error("拒绝恢复");
      state=value.state;
      return {id,state};
    } } };
  const worker = createContext({chrome, URL}); runInContext(code, worker);
  const page = createContext({chrome, URL, document:{}, setInterval, clearInterval}); runInContext(code, page);
  return { session:callback => page.createSquareWindowSession(callback), changes, activated, bounds, get state() { return state; }, external(value) { state=value; bounds.emit({id:9,state}); } };
}

test("普通和最大化窗口退出时恢复原状", async () => {
  for (const start of ["normal","maximized"]) {
    const env = environment(start), session = env.session(() => assert.fail("主动退出不应调用回调"));
    assert.equal(await session.enter(), true); assert.equal(env.state,"fullscreen");
    await session.exit(); assert.equal(env.state,start); assert.deepEqual(env.changes,["fullscreen",start]);
  }
});
test("原本全屏的窗口不会被退出", async () => {
  const env=environment("fullscreen"), session=env.session(() => {});
  assert.equal(await session.enter(),true); assert.equal(session.preexisting,true); await session.exit(); assert.equal(env.state,"fullscreen"); assert.deepEqual(env.changes,[]);
});
test("切换标签恢复窗口并通知页面", async () => {
  const env=environment("maximized"); let left=0; const session=env.session(() => left++);
  assert.equal(await session.enter(),true); env.activated.emit({windowId:9,tabId:10}); await tick(); await tick();
  assert.equal(env.state,"maximized"); assert.equal(left,1); session.destroy();
});
test("用户手动退出全屏时保留用户选择", async () => {
  const env=environment(); let left=0; const session=env.session(() => left++);
  assert.equal(await session.enter(),true); env.external("normal"); await tick();
  assert.equal(left,1); assert.deepEqual(env.changes,["fullscreen"]); session.destroy();
});
test("外部退出后仍能再次进入并正常恢复", async () => {
  const env=environment(); let left=0; const session=env.session(() => left++);
  assert.equal(await session.enter(),true); env.external("normal"); await tick();
  assert.equal(await session.enter(),true); await session.exit(); assert.equal(left,1); assert.equal(env.state,"normal");
});
test("页面卸载断开会恢复全屏前的状态", async () => {
  const env=environment(); const session=env.session(() => {});
  assert.equal(await session.enter(),true); session.destroy(); await tick(); await tick(); assert.equal(env.state,"normal");
});
test("恢复被拒且仍处于全屏时提示用户", async () => {
  const env = environment("normal", true);
  const session = env.session(() => {});
  assert.equal(await session.enter(), true);
  await assert.rejects(session.exit(), /F11/);
  assert.equal(env.state, "fullscreen");
});
test("进入期间立即退出可完成并恢复窗口", async () => {
  const env = environment();
  const session = env.session(() => {});
  const entering = session.enter();
  const leaving = session.exit();
  assert.equal(await entering, false);
  await leaving;
  assert.equal(env.state, "normal");
});
