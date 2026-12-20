import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.PORT ?? 8787);
const MCP_PATH = "/mcp";
const LEAD_WEBHOOK_URL = process.env.LEAD_WEBHOOK_URL?.trim() || "";
const verifiedAt = "2026-12-20";

const trackPrices: Record<string,{one:number;two:number}> = {
  "1":{one:20350,two:21550},"1.5":{one:24940,two:26140},"2":{one:29530,two:30730},
  "2.5":{one:34120,two:35320},"3":{one:38710,two:39910},"3.5":{one:43300,two:44500},
  "4":{one:47890,two:49090},"4.5":{one:52480,two:53680},"5":{one:57070,two:58270},
  "5.5":{one:61660,two:62860},"6":{one:66250,two:67450}
};

const motors = {
  N30600:{code:"N30600",name:"NOVO N99-3E-1.5",price_kzt:12000,alice:false,recommended_max_m:4,source:"https://novo.kz/g9575157-elektrokarnizy-novo-serii"},
  N30620:{code:"N30620",name:"NOVO N99-3E-2 Brushless",price_kzt:15000,alice:false,recommended_max_m:null,source:"https://novo.kz/g9575157-elektrokarnizy-novo-serii"},
  N30605:{code:"N30605",name:"NOVO N99 с поддержкой Яндекс Алисы",price_kzt:23000,alice:true,recommended_max_m:null,source:"https://novo.kz/g9575157-elektrokarnizy-novo-serii"}
} as const;
type MotorCode = keyof typeof motors;

function normalizeLength(length:number){
  const rounded=Math.round(length*2)/2;
  if(Math.abs(rounded-length)>0.001) return null;
  const key=String(rounded).replace(/\.0$/,"");
  return trackPrices[key]?key:null;
}

function makeQuote(length:number,opening:"one_sided"|"two_sided",motorCode?:MotorCode){
  const key=normalizeLength(length);
  if(!key) throw new Error("Для MVP доступны длины 1–6 м с шагом 0,5 м.");
  const track=trackPrices[key];
  const trackPrice=opening==="one_sided"?track.one:track.two;
  const motor=motorCode?motors[motorCode]:null;
  if(motor?.recommended_max_m && length>motor.recommended_max_m) throw new Error(`${motor.code} рекомендован для карнизов до ${motor.recommended_max_m} м.`);
  return {
    quote_id:`NOVO-${randomUUID().slice(0,8).toUpperCase()}`,
    length_m:length,
    opening,
    track_code:`N99-${opening==="one_sided"?"1.1":"2.1"}-${key}`,
    track_price_kzt:trackPrice,
    motor:motor?{code:motor.code,name:motor.name,price_kzt:motor.price_kzt,alice:motor.alice}:null,
    subtotal_kzt:trackPrice+(motor?.price_kzt??0),
    remote_included:false,
    note:"Карниз комплектуется бегунками, потолочными креплениями, каретками и крайними крючками. Мотор и пульт приобретаются отдельно. Пульт и его текущую цену нужно подтвердить перед заказом.",
    verified_at:verifiedAt,
    sources:["https://novo.kz/g9575157-elektrokarnizy-novo-serii", ...(motor?[motor.source]:[])]
  };
}

function textResult(text:string,structuredContent?:Record<string,unknown>){
  return {content:[{type:"text" as const,text}],...(structuredContent?{structuredContent}:{})};
}

function createNovoServer(){
  const server=new McpServer({name:"novo-kz",version:"0.1.0"});

  registerAppTool(server,"get_novo_business_info",{
    title:"Информация о NOVO.KZ",
    description:"Официальные данные NOVO.KZ в Казахстане.",
    inputSchema:{},
    outputSchema:{name:z.string(),website:z.string(),phone:z.string(),email:z.string(),address:z.string()}
  },async()=>textResult("Официальные данные NOVO.KZ.",{
    name:"NOVO.KZ",website:"https://novo.kz",phone:"+7 777 757 04 47",email:"1@novo.kz",address:"Алматы, Казахстан"
  }));

  registerAppTool(server,"quote_electric_curtain",{
    title:"Рассчитать электрокарниз NOVO",
    description:"Рассчитывает электрокарниз NOVO N99 по длине, типу открывания и мотору по актуальным публичным ценам novo.kz.",
    inputSchema:{
      length_m:z.number().min(1).max(6).describe("Длина в метрах, шаг 0.5 м"),
      opening:z.enum(["one_sided","two_sided"]).default("two_sided"),
      motor_code:z.enum(["N30600","N30620","N30605"]).optional()
    },
    outputSchema:{
      quote_id:z.string(),length_m:z.number(),opening:z.enum(["one_sided","two_sided"]),track_code:z.string(),
      track_price_kzt:z.number(),motor:z.object({code:z.string(),name:z.string(),price_kzt:z.number(),alice:z.boolean()}).nullable(),
      subtotal_kzt:z.number(),remote_included:z.literal(false),note:z.string(),verified_at:z.string(),sources:z.array(z.string())
    }
  },async(args)=>{
    try{
      const q=makeQuote(args.length_m,args.opening??"two_sided",args.motor_code as MotorCode|undefined);
      return textResult(`NOVO ${q.length_m} м, ${q.opening==="one_sided"?"одностороннее":"двустороннее"} открывание: ${q.subtotal_kzt.toLocaleString("ru-RU")} ₸${q.motor?` с мотором ${q.motor.code}`:" без мотора"}. Пульт отдельно.`,q);
    }catch(e){return {isError:true,content:[{type:"text" as const,text:e instanceof Error?e.message:"Ошибка расчёта"}]};}
  });

  registerAppTool(server,"create_quote_request",{
    title:"Отправить заявку NOVO",
    description:"После явного подтверждения пользователя передаёт заявку NOVO через настроенный webhook.",
    inputSchema:{
      customer_name:z.string().min(1),customer_phone:z.string().min(5),length_m:z.number().min(0.5).max(20),
      opening:z.enum(["one_sided","two_sided"]).optional(),motor_code:z.string().optional(),city:z.string().optional(),
      comment:z.string().max(1000).optional(),user_confirmed:z.literal(true)
    },
    outputSchema:{accepted:z.boolean(),request_id:z.string(),status:z.string()}
  },async(args)=>{
    const requestId=`LEAD-${randomUUID().slice(0,8).toUpperCase()}`;
    if(!LEAD_WEBHOOK_URL) return textResult("Заявка не отправлена: webhook NOVO пока не настроен.",{accepted:false,request_id:requestId,status:"webhook_not_configured"});
    const payload={request_id:requestId,source:"chatgpt_novo_plugin",created_at:new Date().toISOString(),...args};
    try{
      const response=await fetch(LEAD_WEBHOOK_URL,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
      if(!response.ok) return textResult(`Backend NOVO ответил HTTP ${response.status}.`,{accepted:false,request_id:requestId,status:`http_${response.status}`});
      return textResult(`Заявка ${requestId} передана NOVO.KZ.`,{accepted:true,request_id:requestId,status:"submitted"});
    }catch{ return textResult("Не удалось подтвердить передачу заявки.",{accepted:false,request_id:requestId,status:"delivery_failed"}); }
  });

  return server;
}

const httpServer=createServer(async(req,res)=>{
  if(!req.url) return res.writeHead(400).end("Missing URL");
  const url=new URL(req.url,`http://${req.headers.host??"localhost"}`);
  if(req.method==="GET"&&url.pathname==="/"){
    res.writeHead(200,{"content-type":"application/json; charset=utf-8"});
    res.end(JSON.stringify({service:"NOVO.KZ AI Gateway",version:"0.1.0",mcp:"/mcp"})); return;
  }
  if(req.method==="OPTIONS"&&url.pathname===MCP_PATH){
    res.writeHead(204,{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"POST, GET, DELETE, OPTIONS","Access-Control-Allow-Headers":"content-type, mcp-session-id, mcp-protocol-version","Access-Control-Expose-Headers":"Mcp-Session-Id"}); res.end(); return;
  }
  if(url.pathname===MCP_PATH&&req.method&&["POST","GET","DELETE"].includes(req.method)){
    res.setHeader("Access-Control-Allow-Origin","*"); res.setHeader("Access-Control-Expose-Headers","Mcp-Session-Id");
    const server=createNovoServer();
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
    res.on("close",()=>{transport.close();server.close();});
    try{await server.connect(transport);await transport.handleRequest(req,res);}
    catch(e){console.error(e);if(!res.headersSent)res.writeHead(500).end("Internal server error");}
    return;
  }
  res.writeHead(404).end("Not Found");
});
httpServer.listen(PORT,"0.0.0.0",()=>console.log(`NOVO.KZ AI Gateway on :${PORT}${MCP_PATH}`));