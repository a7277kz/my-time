const $=s=>document.querySelector(s), day=86400000, minute=60000
let cfg=JSON.parse(localStorage.myTime||'null')||{lat:43.2389,lon:76.8897,asr:2,fajr:18,isha:17,zone:0,delay:20,kk:false}
let log=JSON.parse(localStorage.mySleep||'{}'),tab=0,stamp=''
const t=(r,k)=>cfg.kk?k:r, pad=n=>String(n).padStart(2,'0')
const iso=d=>new Date(d).toISOString().slice(0,10)
function zone(ms){
 const y=new Date(ms).getUTCFullYear()
 const sunday=m=>Date.UTC(y,m,31)-new Date(Date.UTC(y,m,31)).getUTCDay()*day-5*3600000
 return cfg.zone||(ms>=sunday(2)&&ms<sunday(9)?7:6)
}
function clock(ms,z=zone(ms)){
 return Number.isFinite(ms)?new Date(ms+z*3600000).toISOString().slice(11,16):'—'
}
// Approximate solar transit, declination and hour angles at local noon.
function prayers(d){
 const rad=Math.PI/180,s=x=>Math.sin(x*rad),c=x=>Math.cos(x*rad)
 const n=d/day-10957.5+(12-cfg.lon/15)/24
 const g=357.529+.98560028*n,L=280.459+.98564736*n
 const e=23.439-.00000036*n,l=L+1.915*s(g)+.02*s(2*g)
 const a=Math.atan2(c(e)*s(l),c(l))/rad,dec=Math.asin(s(e)*s(l))/rad
 const eq=4*((L-a+360180)%360-180)
 const noon=720-4*cfg.lon-eq
 const angle=h=>4*Math.acos((s(h)-s(cfg.lat)*s(dec))/(c(cfg.lat)*c(dec)))/rad
 const asr=Math.atan(1/(cfg.asr+Math.tan(Math.abs(cfg.lat-dec)*rad)))/rad
 return [-angle(-cfg.fajr),-angle(-.833),0,angle(asr),angle(-.833),angle(-cfg.isha)].map(x=>d+Math.round(noon+x)*minute)
}
const row=(a,b,c='')=>'<div class="row"><span>'+a+'</span><b>'+b+'</b><small>'+c+'</small></div>'
const dur=x=>Math.floor(x/60)+':'+pad(x%60)
const input=(name,label,v,min,max,step=1)=>'<label>'+label+'<input required type="number" name="'+name+'" value="'+v+'" min="'+min+'" max="'+max+'" step="'+step+'"></label>'
const select=(name,label,options)=>'<label>'+label+'<select name="'+name+'">'+options.map(([v,s])=>'<option value="'+v+'" '+(cfg[name]===v?'selected':'')+'>'+s+'</option>').join('')+'</select></label>'
function render(){
 const d=Date.parse(iso(Date.now()+5*3600000)), date=iso(d),p=prayers(d)
 stamp=date
 document.documentElement.lang=t('ru','kk')
 $('#title').textContent=t('Моё время','Менің уақытым')
 $('#lang').textContent=t('ҚАЗ','РУС')
 $('nav').innerHTML=[t('Сегодня','Бүгін'),t('Сон','Ұйқы'),t('Настройки','Баптаулар')].map((s,i)=>'<button class="'+(i===tab?'active':'')+'">'+s+'</button>').join('')
 document.querySelectorAll('nav button').forEach((b,i)=>b.onclick=()=>{tab=i;render()})
 const box=$('article')
 if(tab===0){
 const names=t('Фаджр Восход Зухр Аср Магриб Иша','Таң Күн Бесін Екінті Ақшам Құптан').split(' ')
 box.innerHTML='<h3>'+t('Намазы','Намаз уақыты')+'</h3>'+row('',t('Личное','Жеке'),'UTC+5')+p.map((v,i)=>row(names[i],clock(v),clock(v,5))).join('')+'<p>'+t('Магриб совпадает с закатом. Расчёт ориентировочный. Сверьте с расписанием мечети.','Ақшам күн батқанда басталады. Есеп шамамен берілген. Мешіт кестесімен салыстырыңыз.')+'</p>'+locationText()
 }else if(tab===1){
 const start=prayers(d-day)[5]+cfg.delay*minute,end=p[0],night=Math.floor((end-start)/minute)
 let plan=t('Расчёт недоступен для этой широты','Бұл ендікте есептеу мүмкін емес')
 if(night>0){
 const deficit=Math.max(0,510-night),nap=Math.min(120,deficit,Math.max(0,(p[4]-p[2])/minute-cfg.delay)),morning=deficit-nap
 const span=(a,m)=>clock(a)+' – '+clock(a+m*minute)
 plan=row(t('С прошлой ночи','Өткен түннен'),dur(night))+'<p>'+span(start,night)+'</p>'
 if(morning)plan+=row(t('После Фаджра','Таңнан кейін'),dur(morning))+'<p>'+span(end+cfg.delay*minute,morning)+'</p>'
 if(nap)plan+=row(t('После Зухра','Бесіннен кейін'),dur(nap))+'<p>'+span(p[2]+cfg.delay*minute,nap)+'</p>'
 }
 const days=Array.from({length:30},(_,i)=>iso(d-i*day)).filter(k=>k in log)
 const avg=days.length?Math.round(days.reduce((s,k)=>s+log[k],0)/days.length):0
 box.innerHTML='<h3>'+t('План сна · личное время','Ұйқы жоспары · жеке уақыт')+'</h3>'+plan+'<h3>'+t('Дневник · цель 8:30','Күнделік · мақсат 8:30')+'</h3><form><label>'+t('Дата пробуждения','Оянған күн')+'<input required name="date" type="date" max="'+date+'" value="'+date+'"></label>'+input('h',t('Всего часов сна','Жалпы ұйқы сағаты'),'',0,24)+input('m',t('Минуты','Минут'),0,0,59)+'<button>'+t('Сохранить','Сақтау')+'</button></form><p>'+t('За 30 дней заполнено ','30 күнде толтырылды ')+days.length+'/30</p>'+(days.length?row(t('Среднее','Орташа'),dur(avg))+row(t('В пределах 8–9 ч','8–9 сағат'),days.filter(k=>log[k]>=480&&log[k]<=540).length+'/'+days.length)+days.map(k=>row(k,dur(log[k]),(log[k]>=510?'+':'−')+dur(Math.abs(log[k]-510)))).join(''):'')
 const f=$('form'),load=()=>{let v=log[f.date.value];f.h.value=v==null?'':Math.floor(v/60);f.m.value=v%60||0}
 f.date.onchange=load;load()
 f.onsubmit=e=>{e.preventDefault();let v=60*f.h.value+Number(f.m.value);if(v>1440)return alert(t('Максимум 24 часа','Ең көбі 24 сағат'));log[f.date.value]=v;localStorage.mySleep=JSON.stringify(log);render()}
 }else{
 box.innerHTML='<form>'+select('zone',t('Личное время','Жеке уақыт'),[[0,t('По сезону','Маусым бойынша')],[6,'UTC+6'],[7,'UTC+7']])+'<p>'+t('UTC+7 с последнего воскресенья марта до последнего воскресенья октября. Зимой UTC+6.','Наурыздың соңғы жексенбісінен қазанның соңғы жексенбісіне дейін UTC+7. Қыста UTC+6.')+'</p>'+select('asr',t('Аср','Екінті'),[[2,t('Ханафи','Ханафи')],[1,t('Шафии','Шафиғи')]])+input('fajr',t('Фаджр °','Таң °'),cfg.fajr,10,24,.1)+input('isha',t('Иша °','Құптан °'),cfg.isha,10,24,.1)+input('delay',t('До сна после намаза, мин','Намаздан соң ұйқыға дейін, мин'),cfg.delay,0,120)+input('lat',t('Широта','Ендік'),cfg.lat,-89,89,'any')+input('lon',t('Долгота','Бойлық'),cfg.lon,-180,180,'any')+'<button type="button" id="geo">'+t('Определить координаты','Орнымды анықтау')+'</button> <button>'+t('Сохранить','Сақтау')+'</button></form>'
 const f=$('form')
 $('#geo').onclick=()=>navigator.geolocation.getCurrentPosition(({coords:c})=>{f.lat.value=c.latitude.toFixed(4);f.lon.value=c.longitude.toFixed(4)},()=>alert(t('Введите координаты вручную','Координаттарды қолмен енгізіңіз')))
 f.onsubmit=e=>{e.preventDefault();for(const [k,v] of new FormData(f))cfg[k]=Number(v);save();tab=0;render()}
 }
 tick()
}
function locationText(){return cfg.lat===43.2389&&cfg.lon===76.8897?'Алматы':cfg.lat.toFixed(3)+'°, '+cfg.lon.toFixed(3)+'°'}
function save(){localStorage.myTime=JSON.stringify(cfg)}
function tick(){
 const now=Date.now(),z=zone(now)
 if(stamp!==iso(now+5*3600000))return render()
 const date=new Date(now+z*3600000).toLocaleDateString(t('ru','kk'),{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'})
 $('#hero').innerHTML=date+' · UTC+'+z+'<h1>'+clock(now)+'</h1>'+t('Официальное время','Ресми уақыт')+' · '+clock(now,5)+' &nbsp; UTC+5'
}
$('#lang').onclick=()=>{cfg.kk=!cfg.kk;save();render()}
render();setInterval(tick,1000)
if('serviceWorker' in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js')
