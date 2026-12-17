import { strToU8, zipSync } from "fflate";

// Build a Manifest V3 companion scoped to the Geostats installation that
// provided the download. No access to Geocaching or Project-GC is needed.
export function schedulerFiles(origin: string) {
  const site = new URL(origin);
  if (
    site.origin !== origin ||
    (site.protocol !== "https:" &&
      !(
        site.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(site.hostname)
      ))
  )
    throw new Error("Use a secure Geostats origin.");
  const manifest = {
    manifest_version: 3,
    name: "Geostats checker scheduler",
    version: "1.0.2",
    description:
      "Wake Geostats for daily checker updates while this browser is running.",
    permissions: ["alarms", "storage"],
    background: { service_worker: "worker.js" },
    content_scripts: [
      {
        matches: [site.protocol + "//" + site.hostname + "/*"],
        js: ["schedule.js"],
      },
    ],
  };
  const host = "const appOrigin = " + JSON.stringify(origin) + ";\n";
  const worker =
    host +
    `
const alarm = "checker-refresh";
const runner = appOrigin + "/checker-refresh";
async function schedule(due) {
  await chrome.storage.local.set({due});
  if (due === null) return chrome.alarms.clear(alarm);
  await chrome.alarms.create(alarm, {when: Math.max(Date.now()+60000,due)});
}
async function wake() {
  // Retry if the browser goes offline or sign-in fails before the page loads.
  await schedule(Date.now()+3600000);
  if (!navigator.onLine) return;
  const {runnerId}=await chrome.storage.session.get("runnerId");
  if (typeof runnerId==="number") {
    // A long batch can still be active when the fallback alarm fires.
    try {
      const status=await chrome.tabs.sendMessage(runnerId,{running:true});
      if(status==="active") return;
      if(status==="stopped") await chrome.tabs.remove(runnerId);
    } catch { /* The tab was closed or navigated away. */ }
  }
  const tab = await chrome.tabs.create({url:runner,active:false});
  await chrome.storage.session.set({runnerId:tab.id});
}
chrome.alarms.onAlarm.addListener(item => { if(item.name===alarm) void wake(); });
chrome.runtime.onStartup.addListener(async()=>{
  const {due}=await chrome.storage.local.get("due");
  if(typeof due==="number") await schedule(due);
});
chrome.runtime.onMessage.addListener((message,sender)=>{
  if(sender.id!==chrome.runtime.id || !sender.tab || new URL(sender.url).origin!==appOrigin) return;
  if(message.due===null || Number.isFinite(message.due)) void schedule(message.due);
  if(message.done && sender.url===runner) {
    chrome.storage.session.get("runnerId").then(({runnerId})=>{
      if(runnerId===sender.tab.id) return chrome.tabs.remove(runnerId);
    });
  }
});
`;
  const content =
    host +
    `
if(location.origin===appOrigin){
  const root=document.documentElement;
  let previous;
  function publish() {
    const raw=root.getAttribute("data-geostats-next-refresh");
    if(raw===null || previous===raw)return;
    previous=raw;
    const due=raw==="off"?null:Number(raw);
    chrome.runtime.sendMessage({due});
  }
  new MutationObserver(publish).observe(root,{attributes:true,attributeFilter:["data-geostats-next-refresh"]});
  publish();
  if(location.pathname==="/checker-refresh"){
    const running=()=>root.hasAttribute("data-geostats-refresh-running");
    chrome.runtime.onMessage.addListener((message,sender,respond)=>{
      if(message.running && location.href===appOrigin+"/checker-refresh")
        respond(running()?"active":"stopped");
    });
    const finish=()=>{
      if(location.pathname!=="/checker-refresh")return;
      chrome.runtime.sendMessage({done:true});
    };
    const observer=new MutationObserver(()=>{
      if(root.hasAttribute("data-refresh-settled")){observer.disconnect();finish();}
    });
    observer.observe(root,{attributes:true,attributeFilter:["data-refresh-settled"]});
    if(root.hasAttribute("data-refresh-settled"))finish();
    // A batch can include multiple 15-minute captures. Leave active work alone.
    setTimeout(()=>{if(!running())finish();},20*60000);
  }
}
`;
  return {
    "manifest.json": JSON.stringify(manifest, null, 2),
    "worker.js": worker,
    "schedule.js": content,
  };
}

export function downloadScheduler() {
  const files = schedulerFiles(location.origin);
  const bytes = zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, value]) => [name, strToU8(value)]),
    ),
  );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: "application/zip" }),
  );
  link.download = "geostats-checker-scheduler.zip";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
