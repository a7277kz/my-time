import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.PORT ?? 8787);
const MCP_PATH = "/mcp";
const LEAD_WEBHOOK_URL = process.env.LEAD_WEBHOOK_URL?.trim() || "";

const tenant = {
  id: "novo-kz",
  name: "NOVO.KZ",
  website: "https://novo.kz",
  phone: "+7 777 757 04 47",
  email: "1@novo.kz",
  address: "Бродского 37/E, Алматы, Казахстан",
  currency: "KZT",
  catalogGroups: [
    { id:"all", name:"Вся продукция NOVO", url:"https://novo.kz/g3858912-novo" },
    { id:"n99", name:"Электрокарнизы NOVO N99", url:"https://novo.kz/g9575157-elektrokarnizy-novo-serii" },
    { id:"n31", name:"Электрокарнизы и моторы NOVO N31", url:"https://novo.kz/g9575162-elektrokarnizy-motory-novo" },
    { id:"tx", name:"Электрокарнизы NOVO TX", url:"https://novo.kz/g9575187-elektrokarnizy-serii-novo" },
    { id:"n21", name:"Электрокарнизы NOVO N21", url:"https://novo.kz/g9575214-elektrokarnizy-serii-novo" },
    { id:"roller", name:"Рулонные шторы и моторы NOVO", url:"https://novo.kz/g9576094-rulonnye-shtory-motory" },
    { id:"remotes", name:"Пульты управления NOVO", url:"https://novo.kz/g9576895-pulty-upravleniya-novo" },
    { id:"lift", name:"Лифт-системы NOVO", url:"https://novo.kz/g9576902-lift-sistemy-novo" },
    { id:"skylight", name:"Системы солнцезащиты NOVO SkyLight", url:"https://novo.kz/g9576907-sistemy-solntsezaschity-novo" }
  ]
} as const;

function textResult(text:string, structuredContent?:Record<string,unknown>){
  return {content:[{type:"text" as const,text}], ...(structuredContent?{structuredContent}:{})};
}
function htmlToText(html:string){
  return html.replace(/<script[\s\S]*?<\/script>/gi," ")
    .replace(/<style[\s\S]*?<\/style>/gi," ")
    .replace(/<[^>]+>/g," ")
    .replace(/&nbsp;/gi," ").replace(/&amp;/gi,"&")
    .replace(/&#8376;|&tenge;/gi,"₸").replace(/\s+/g," ").trim();
}
async function fetchText(url:string){
  const r=await fetch(url,{headers:{"user-agent":"NOVO-AI-Gateway/0.2 (+https://novo.kz)","accept":"text/html"},signal:AbortSignal.timeout(12000)});
  if(!r.ok) throw new Error(`NOVO catalog HTTP ${r.status}`);
  return htmlToText(await r.text());
}
function snippets(text:string, query:string){
  const terms=query.toLowerCase().split(/\s+/).filter(x=>x.length>1);
  const lower=text.toLowerCase();
  const hits:number[]=[];
  for(const term of terms){let p=0; while((p=lower.indexOf(term,p))>=0 && hits.length<30){hits.push(p);p+=term.length;}}
  return [...new Set(hits)].sort((a,b)=>a-b).slice(0,12).map(p=>text.slice(Math.max(0,p-220),Math.min(text.length,p+520))).filter((v,i,a)=>a.indexOf(v)===i);
}
async function searchCatalog(query:string, group?:string){
  const groups=group && group!=="all" ? tenant.catalogGroups.filter(g=>g.id===group) : tenant.catalogGroups;
  const results:any[]=[];
  for(const g of groups){
    try{
      const pages=[g.url, `${g.url}/page_2`];
      for(const url of pages){
        const text=await fetchText(url);
        const found=snippets(text,query);
        if(found.length) results.push({group_id:g.id,group_name:g.name,url,snippets:found.slice(0,5)});
      }
    }catch{}
  }
  return results;
}
function productPageAllowed(url:string){
  try{const u=new URL(url);return (u.hostname==="novo.kz"||u.hostname==="www.novo.kz") && /^\/p\d+/.test(u.pathname);}catch{return false;}
}

function createNovoServer(){
  const server=new McpServer({name:"novo-kz",version:"0.2.0"});

  registerAppTool(server,"get_novo_business_info",{
    title:"Информация о NOVO.KZ",
    description:"Официальные данные NOVO.KZ в Казахстане.",
    inputSchema:{},
    outputSchema:{tenant_id:z.string(),name:z.string(),website:z.string(),phone:z.string(),email:z.string(),address:z.string()}
  },async()=>textResult("Официальные данные NOVO.KZ.",{tenant_id:tenant.id,name:tenant.name,website:tenant.website,phone:tenant.phone,email:tenant.email,address:tenant.address}));

  registerAppTool(server,"list_novo_catalog_groups",{
    title:"Разделы каталога NOVO",
    description:"Возвращает разделы официального каталога NOVO.KZ. Используй перед поиском, если категория товара неясна.",
    inputSchema:{},
    outputSchema:{groups:z.array(z.object({id:z.string(),name:z.string(),url:z.string()}))}
  },async()=>textResult("Разделы официального каталога NOVO.KZ.",{groups:tenant.catalogGroups}));

  registerAppTool(server,"search_novo_products",{
    title:"Найти товары NOVO",
    description:"Ищет товары, артикулы, цены, наличие, серии и совместимость в живом официальном каталоге novo.kz. Используй для любого запроса о продукции NOVO, а не только для электрокарнизов.",
    inputSchema:{query:z.string().min(2),group:z.enum(["all","n99","n31","tx","n21","roller","remotes","lift","skylight"]).optional()},
    outputSchema:{query:z.string(),source_live:z.boolean(),results:z.array(z.object({group_id:z.string(),group_name:z.string(),url:z.string(),snippets:z.array(z.string())}))}
  },async(args)=>{
    const results=await searchCatalog(args.query,args.group);
    return textResult(results.length?`Найдены совпадения в официальном каталоге NOVO.KZ по запросу «${args.query}».`:`В доступных разделах novo.kz совпадений по запросу «${args.query}» не найдено.`,{query:args.query,source_live:true,results});
  });

  registerAppTool(server,"get_novo_product",{
    title:"Получить карточку товара NOVO",
    description:"Читает актуальную карточку товара непосредственно с novo.kz: цену, наличие, характеристики, комплектацию и совместимость. Передавай только URL карточки novo.kz.",
    inputSchema:{url:z.string().url()},
    outputSchema:{url:z.string(),source_live:z.boolean(),page_text:z.string()}
  },async(args)=>{
    if(!productPageAllowed(args.url)) return {isError:true,content:[{type:"text" as const,text:"Разрешены только карточки товаров novo.kz."}]};
    const page_text=(await fetchText(args.url)).slice(0,18000);
    return textResult("Актуальная карточка товара с novo.kz.",{url:args.url,source_live:true,page_text});
  });

  registerAppTool(server,"configure_novo_product",{
    title:"Подобрать или рассчитать изделие NOVO",
    description:"Собирает параметры для размерных и проектных изделий NOVO. Ищет подходящие варианты в живом каталоге; если точного варианта недостаточно, возвращает необходимость уточнения/расчёта менеджером.",
    inputSchema:{
      product_type:z.enum(["electric_curtain","roller","lift","skylight","blinds","bent_curtain"]),
      length_m:z.number().positive().optional(),width_m:z.number().positive().optional(),height_m:z.number().positive().optional(),
      opening:z.enum(["one_sided","two_sided"]).optional(),series:z.string().optional(),smart_home:z.string().optional(),notes:z.string().optional()
    },
    outputSchema:{status:z.enum(["catalog_matches","needs_dimensions","project_quote"]),search_query:z.string(),matches:z.array(z.any()),message:z.string()}
  },async(args)=>{
    const dims=[args.length_m&&`${args.length_m} м`,args.width_m&&`ширина ${args.width_m} м`,args.height_m&&`высота ${args.height_m} м`].filter(Boolean).join(" ");
    const typeNames:any={electric_curtain:"электрокарниз",roller:"рулонные шторы",lift:"лифт-система",skylight:"SkyLight",blinds:"жалюзи",bent_curtain:"гнутый электрокарниз"};
    const q=[typeNames[args.product_type],args.series,dims,args.opening==="one_sided"?"односторонний":args.opening==="two_sided"?"двусторонний":"",args.smart_home].filter(Boolean).join(" ");
    const project=["skylight","bent_curtain"].includes(args.product_type);
    const missing=!args.length_m && !args.width_m;
    const matches=await searchCatalog(q);
    const status=project?"project_quote":missing?"needs_dimensions":"catalog_matches";
    const message=project?"Это проектное изделие: найденные позиции являются ориентиром; для финального расчёта нужно собрать геометрию/размеры и передать заявку NOVO.":missing?"Для точного подбора нужен размер изделия.":"Найдены варианты в актуальном каталоге NOVO.KZ; перед ответом проверь цену, наличие и комплектацию в найденной карточке.";
    return textResult(message,{status,search_query:q,matches,message});
  });

  registerAppTool(server,"create_quote_request",{
    title:"Отправить заявку NOVO",
    description:"После явного подтверждения пользователя передаёт заявку NOVO через настроенный webhook. Подходит для любого изделия NOVO.",
    inputSchema:{
      customer_name:z.string().min(1),customer_phone:z.string().min(5),product_request:z.string().min(2),
      city:z.string().optional(),configuration:z.record(z.any()).optional(),comment:z.string().max(2000).optional(),user_confirmed:z.literal(true)
    },
    outputSchema:{accepted:z.boolean(),request_id:z.string(),status:z.string()}
  },async(args)=>{
    const requestId=`LEAD-${randomUUID().slice(0,8).toUpperCase()}`;
    if(!LEAD_WEBHOOK_URL) return textResult("Заявка не отправлена: webhook NOVO пока не настроен.",{accepted:false,request_id:requestId,status:"webhook_not_configured"});
    const payload={request_id:requestId,tenant_id:tenant.id,source:"chatgpt_novo_plugin",created_at:new Date().toISOString(),...args};
    try{
      const response=await fetch(LEAD_WEBHOOK_URL,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
      if(!response.ok) return textResult(`Backend NOVO ответил HTTP ${response.status}.`,{accepted:false,request_id:requestId,status:`http_${response.status}`});
      return textResult(`Заявка ${requestId} передана NOVO.KZ.`,{accepted:true,request_id:requestId,status:"submitted"});
    }catch{return textResult("Не удалось подтвердить передачу заявки.",{accepted:false,request_id:requestId,status:"delivery_failed"});}
  });
  return server;
}

const httpServer=createServer(async(req,res)=>{
  if(!req.url) return res.writeHead(400).end("Missing URL");
  const url=new URL(req.url,`http://${req.headers.host??"localhost"}`);
  if(req.method==="GET"&&url.pathname==="/"){
    res.writeHead(200,{"content-type":"application/json; charset=utf-8"});
    res.end(JSON.stringify({service:"NOVO.KZ AI Gateway",tenant:tenant.id,version:"0.2.0",catalog_source:tenant.website,mcp:"/mcp"}));return;
  }
  if(req.method==="OPTIONS"&&url.pathname===MCP_PATH){
    res.writeHead(204,{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"POST, GET, DELETE, OPTIONS","Access-Control-Allow-Headers":"content-type, mcp-session-id, mcp-protocol-version","Access-Control-Expose-Headers":"Mcp-Session-Id"});res.end();return;
  }
  if(url.pathname===MCP_PATH&&req.method&&["POST","GET","DELETE"].includes(req.method)){
    res.setHeader("Access-Control-Allow-Origin","*");res.setHeader("Access-Control-Expose-Headers","Mcp-Session-Id");
    const server=createNovoServer();const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
    res.on("close",()=>{transport.close();server.close();});
    try{await server.connect(transport);await transport.handleRequest(req,res);}
    catch(e){console.error(e);if(!res.headersSent)res.writeHead(500).end("Internal server error");}
    return;
  }
  res.writeHead(404).end("Not Found");
});
httpServer.listen(PORT,"0.0.0.0",()=>console.log(`NOVO.KZ AI Gateway on :${PORT}${MCP_PATH}`));