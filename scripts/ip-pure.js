let node=$environment.params.node;
function flag(c){return c?String.fromCodePoint(...[...c.toUpperCase()].map(x=>127397+x.charCodeAt())):""}
function city(c){return c=="Shazhouba"?"赣州市":c||""}
function isp(s){return (s||"-").replace(/China Mobile.*|CMNET/i,"中国移动").replace(/Chinanet|China Telecom/i,"中国电信").replace(/China Unicom|CNC/i,"中国联通")}
$httpClient.get({url:"http://ip-api.com/json/?lang=zh-CN",node:"DIRECT"},(e,r,d)=>{
 let a={};try{a=JSON.parse(d)||{}}catch(x){}
 $httpClient.get({url:"http://ip-api.com/json/?lang=zh-CN",node:node},(e2,r2,d2)=>{
  let b={};try{b=JSON.parse(d2)||{}}catch(x){}
  $httpClient.get({url:"https://my.ippure.com/v1/info",node:node},(e3,r3,d3)=>{
   let j={};try{j=JSON.parse(d3)||{}}catch(x){}
   let m=`<p style="font-family:-apple-system;font-size:large">-------------------------------</br><b>入口IP</b> : ${a.query||"-"}</br><b>入口位置</b> : ${flag(a.countryCode)} ${a.country||""} ${a.regionName||""} ${city(a.city)}</br><b>入口运营商</b> : ${isp(a.isp)}</br></br><b>落地IP</b> : ${b.query||"-"}</br><b>落地位置</b> : ${flag(b.countryCode)} ${b.country||""} ${b.regionName||""} ${b.city||""}</br><b>落地运营商</b> : ${b.isp||"-"}</br><b>ASN</b> : ${b.as||"-"}</br><b>时区</b> : ${b.timezone||"-"}</br><b>坐标</b> : ${b.lat||"-"}, ${b.lon||"-"}</br><b>IP来源</b> : ${j.isNative===false?"广播IP":"原生IP"}</br><b>IP属性</b> : ${j.isResidential?"住宅IP":"机房IP"}</br><b>IPPure系数</b> : ${j.fraudScore??"-"}%</br>-------------------------------</br><font color=#6959CD><b>节点</b> ➟ ${node}</font></p>`;
   $done({title:"🌿 IPPure",htmlMessage:m});
  });
 });
});
