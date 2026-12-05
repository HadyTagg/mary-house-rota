import { readFileSync, writeFileSync } from "node:fs";
import { demoRota } from "./seed.mjs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8"),
  local = (p) => read("public/" + p);
const plain = (s) =>
  s
    .replace(/^import [\s\S]*?from ["'][^"']+["'];?\s*/gm, "")
    .replace(/^export \{[^}]+\} from [^;]+;$/gm, "")
    .replace(/^export /gm, "");
const uiIcons = plain(local("ui-icons.js"));
const routes = plain(local("manager-routes.js"));
const time = plain(local("rota-time.js"));
const core = ["role-icons.js", "rota-time.js", "shift-names.js", "agency-directory.js", "core.js", "workforce.js","audit-actions.js","audit-model.js"].map((n) => plain(local(n))).join("\n");
const planner = ["team-directory.js","published-planner.js"].map(n=>plain(local(n))).join("\n");
const inline = (s) =>
  "<script>" + s.replace(/<\/script/gi, "<\\/script") + "</script>";
const bridge = `(()=>{
 let route=__MARY_ROUTE__, serial=0;const pending=new Map();
 window.addEventListener("message",e=>{if(e.source!==parent||e.data?.type!=="mh-result")return;const done=pending.get(e.data.id);if(!done)return;pending.delete(e.data.id);done({ok:e.data.ok,status:e.data.status,json:async()=>e.data.value});});
 window.MARY_SIM={path:()=>route.split("?")[0],search:()=>route.split("?")[1]||"",replaceRoute:path=>{route=path;parent.MarySimulator.replaceRoute(path,window);},navigate:path=>parent.postMessage({type:"mh-go",path},"*"),fetch:(url,init)=>new Promise(done=>{const id=++serial;pending.set(id,done);parent.postMessage({type:"mh-request",id,url,init},"*");})};
})();`;
const images = new Map();
function embeddedImage(path) {
  if (!images.has(path)) {
    const bytes = readFileSync(new URL("./public" + path, import.meta.url));
    images.set(path, "data:image/png;base64," + bytes.toString("base64"));
  }
  return images.get(path);
}
const logoData = embeddedImage("/martha-trust-logo.png");
const page = (name, app) =>
  local(name)
    .replace(
      /<link rel="stylesheet" href="\/(typography\.css|style\.css)"\s*\/?>/g,
      (_, file) => "<style>" + local(file) + "</style>",
    )
    .replace('<script type="module" src="/access.js"></script>', () =>
      inline(bridge + "(()=>{" + uiIcons + "\n" + routes + "\n" + time + "\n" + plain(local("access.js")) + "})();"),
    )
    .replace(/<script type="module" src="[^"]+"><\/script>/, () =>
      inline("(()=>{" + uiIcons + "\n" + plain(local("planner-card.js")) + "\n" + plain(local("staff-picker.js")) + "\n" + app + "})();"),
    )
    .replace(/\/martha-[a-z-]+\.png/g, embeddedImage);
const pages = {
  manager: page("index.html", plain(local("role-reorder.js")) + "\n" + core + "\n" + planner + "\n" + plain(local("settings-timeline.js")) + "\n" + plain(local("app.js"))),
  portal: page("portal.html", [time,...["shift-names.js","audit-actions.js","audit-csv.js","audit-screen.js","portal.js"].map(n=>plain(local(n)))].join("\n")),
};
const script =
  "(()=>{const fixture=" +
  JSON.stringify(demoRota()) +
  ";const pages=" +
  JSON.stringify(pages) +
  ";\n" +
  routes + "\n" + core + "\n" + planner +
  "\n" +
  plain(read("published.mjs")) +
  "\n" +
  plain(read("account-lifetimes.mjs")) + "\n" + read("preview-runtime.js") +
  "})();";
const output =
  '<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="' + logoData + '"><title>Martha Trust · Mary House rota preview</title><style>' + local("typography.css") + 'body{margin:0;display:flex;flex-direction:column;height:100dvh;background:var(--canvas);font-size:var(--text-compact)}.demo{background:var(--sky-pale);color:var(--ink);text-align:center;padding:5px}#screen{flex:1;min-height:0}iframe{display:block;width:100%;height:100%;border:0}</style></head><body><div class="demo">Simulated login · Fictional test data · Build 1.19.6-test.14</div><div id="screen"></div>' +
  inline(script) +
  "</body></html>";
writeFileSync(process.argv[2] || "Mary_House_Rota_Preview.html", output);
