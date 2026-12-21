const GROUPS = [
  {id:"all",url:"https://novo.kz/g3858912-novo"},
  {id:"n99",url:"https://novo.kz/g9575157-elektrokarnizy-novo-serii"},
  {id:"n31",url:"https://novo.kz/g9575162-elektrokarnizy-motory-novo"},
  {id:"tx",url:"https://novo.kz/g9575187-elektrokarnizy-serii-novo"},
  {id:"n21",url:"https://novo.kz/g9575214-elektrokarnizy-serii-novo"},
  {id:"roller",url:"https://novo.kz/g9576094-rulonnye-shtory-motory"},
  {id:"remotes",url:"https://novo.kz/g9576895-pulty-upravleniya-novo"},
  {id:"lift",url:"https://novo.kz/g9576902-lift-sistemy-novo"},
  {id:"skylight",url:"https://novo.kz/g9576907-sistemy-solntsezaschity-novo"}
] as const;

export type NovoFeedBuild = {
  generated_at:string;
  scope:string;
  items:any[];
  issues:any[];
  source_urls:string[];
};

const cache = new Map<string,{at:number,value:NovoFeedBuild}>();

function htmlToText(h:string){
  return h
    .replace(/<script[\s\S]*?<\/script>/gi," ")
    .replace(/<style[\s\S]*?<\/style>/gi," ")
    .replace(/<[^>]+>/g," ")
    .replace(/&nbsp;/gi," ")
    .replace(/&amp;/gi,"&")
    .replace(/&quot;/gi,'"')
    .replace(/&#39;|&apos;/gi,"'")
    .replace(/&#8376;|&tenge;/gi,"₸")
    .replace(/\s+/g," ")
    .trim();
}

async function fetchHtml(url:string){
  const r=await fetch(url,{
    headers:{
      "user-agent":"AI-Business-Gateway/0.7 (+https://novo.kz)",
      "accept":"text/html,application/xhtml+xml"
    },
    signal:AbortSignal.timeout(12000)
  });
  if(!r.ok) throw new Error(`catalog_${r.status}`);
  return r.text();
}

function decodeEntities(s:string){
  return s
    .replace(/&quot;/gi,'"')
    .replace(/&#39;|&apos;/gi,"'")
    .replace(/&amp;/gi,"&")
    .replace(/&lt;/gi,"<")
    .replace(/&gt;/gi,">")
    .replace(/&nbsp;/gi," ");
}

function escapeRx(s:string){
  return s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
}

function metaContent(h:string,key:string){
  const k=escapeRx(key);
  const a=new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]+content=["']([^"']+)["']`,"i");
  const b=new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${k}["']`,"i");
  const m=h.match(a)||h.match(b);
  return m?decodeEntities(m[1].trim()):"";
}

function absoluteUrl(v:string,base:string){
  try{return new URL(decodeEntities(v),base).toString();}catch{return "";}
}

function flattenJson(x:any,out:any[]=[]):any[]{
  if(Array.isArray(x)){
    for(const y of x) flattenJson(y,out);
  }else if(x&&typeof x==="object"){
    out.push(x);
    for(const y of Object.values(x)) flattenJson(y,out);
  }
  return out;
}

function jsonLdProducts(h:string){
  const out:any[]=[];
  for(const m of h.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
    try{
      const j=JSON.parse(m[1].trim());
      for(const n of flattenJson(j,[])){
        const t=n?.["@type"];
        if(t==="Product"||(Array.isArray(t)&&t.includes("Product"))) out.push(n);
      }
    }catch{}
  }
  return out;
}

function productAllowed(url:string){
  try{
    const u=new URL(url);
    return (u.hostname==="novo.kz"||u.hostname==="www.novo.kz")&&/^\/p\d+/.test(u.pathname);
  }catch{return false;}
}

function productLinksFromHtml(h:string,base:string){
  const set=new Set<string>();
  for(const m of h.matchAll(/href=["']([^"']*\/p\d+[^"']*)["']/gi)){
    const u=absoluteUrl(m[1],base);
    if(productAllowed(u)) set.add(u.split("#")[0]);
  }
  return [...set];
}

function availabilityValue(v:any){
  const s=String(v??"").toLowerCase();
  if(s.includes("instock")||s.includes("in_stock")||s.includes("в наличии")) return "in_stock";
  if(s.includes("outofstock")||s.includes("out_of_stock")||s.includes("нет в наличии")) return "out_of_stock";
  if(s.includes("preorder")||s.includes("pre_order")) return "pre_order";
  if(s.includes("backorder")) return "backorder";
  return "unknown";
}

function moneyValue(v:any,currency="KZT"){
  const normalized=String(v??"")
    .replace(/\s/g,"")
    .replace(/[^0-9.,-]/g,"")
    .replace(",",".");
  const n=Number(normalized);
  if(!Number.isFinite(n)||n<=0) return "";
  return `${n.toFixed(currency==="KZT"?0:2)} ${currency}`;
}

function csvCell(v:any){
  const s=Array.isArray(v)?v.join(","):String(v??"");
  return /[",\n\r]/.test(s)?`"${s.replace(/"/g,'""')}"`:s;
}

async function mapLimit<T,R>(items:T[],limit:number,fn:(x:T)=>Promise<R>){
  const out:R[]=[];
  let i=0;
  async function worker(){
    while(true){
      const idx=i++;
      if(idx>=items.length) return;
      out[idx]=await fn(items[idx]);
    }
  }
  await Promise.all(Array.from({length:Math.min(limit,Math.max(1,items.length))},()=>worker()));
  return out;
}

async function discoverProductUrls(scope:string){
  const groups=scope==="all"?GROUPS:GROUPS.filter(x=>x.id===scope);
  if(!groups.length) throw new Error("unknown_scope");
  const urls=new Set<string>();
  for(const g of groups){
    let empty=0;
    for(let p=1;p<=10;p++){
      const page=p===1?g.url:`${g.url}/page_${p}`;
      try{
        const links=productLinksFromHtml(await fetchHtml(page),page);
        if(!links.length){
          empty++;
          if(empty>=2) break;
          continue;
        }
        empty=0;
        for(const u of links) urls.add(u);
      }catch{
        empty++;
        if(empty>=2) break;
      }
    }
  }
  return [...urls].slice(0,250);
}

async function extractProduct(url:string){
  try{
    const h=await fetchHtml(url);
    const p=jsonLdProducts(h)[0]??{};
    const offers=Array.isArray(p.offers)?(p.offers[0]??{}):(p.offers??{});
    const title=String(p.name??metaContent(h,"og:title")??"").trim().slice(0,150);
    const description=htmlToText(String(p.description??metaContent(h,"og:description")??title)).slice(0,5000);
    const sku=String(p.sku??p.mpn??"").trim();
    const pageId=(url.match(/\/p(\d+)/)||[])[1]??"";
    const item_id=(sku||`NOVO-${pageId}`).slice(0,160);
    const imageValues=Array.isArray(p.image)?p.image:[p.image??metaContent(h,"og:image")].filter(Boolean);
    const image_url=absoluteUrl(String(imageValues[0]??""),url);
    const canonical=absoluteUrl(String(p.url??offers.url??url),url)||url;
    const currency=String(offers.priceCurrency??"KZT").toUpperCase();
    const price=moneyValue(offers.price??offers.lowPrice,currency);
    const availability=availabilityValue(offers.availability??htmlToText(h));
    const missing=[
      ["item_id",item_id],["title",title],["description",description],
      ["url",canonical],["image_url",image_url],["price",price]
    ].filter(([,v])=>!v).map(([k])=>k);
    if(missing.length) return {ok:false,url,error:"missing_required",missing};

    return {
      ok:true,
      item:{
        item_id,
        title,
        description,
        url:canonical,
        brand:"NOVO",
        seller_name:"NOVO.KZ",
        image_url,
        availability,
        price,
        target_countries:["KZ"],
        store_country:"KZ",
        condition:"new",
        is_eligible_search:true
      }
    };
  }catch(e:any){
    return {ok:false,url,error:String(e?.message??e)};
  }
}

export async function buildNovoFeed(scope="n99",force=false):Promise<NovoFeedBuild>{
  const cached=cache.get(scope);
  if(!force&&cached&&Date.now()-cached.at<15*60*1000) return cached.value;
  const source_urls=await discoverProductUrls(scope);
  const rows=await mapLimit(source_urls,8,extractProduct);
  const items=rows.filter((x:any)=>x.ok).map((x:any)=>x.item);
  const issues=rows.filter((x:any)=>!x.ok);
  const value={generated_at:new Date().toISOString(),scope,items,issues,source_urls};
  cache.set(scope,{at:Date.now(),value});
  return value;
}

export function feedToCsv(feed:NovoFeedBuild){
  const cols=[
    "item_id","title","description","url","brand","seller_name","image_url",
    "availability","price","target_countries","store_country","condition","is_eligible_search"
  ];
  return [
    cols.join(","),
    ...feed.items.map(x=>cols.map(k=>csvCell(x[k])).join(","))
  ].join("\n");
}
