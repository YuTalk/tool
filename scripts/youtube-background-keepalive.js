// YouTube 后台保活：切歌/续播(next)与播放(player/get_watch)响应里递归把 playableInBackground 置 true
(function(){
  try{
    var body=$response.body;
    if(!body){$done({});return}
    var obj=JSON.parse(body);
    (function walk(o){
      if(!o||typeof o!=="object")return;
      if(o.playabilityStatus&&typeof o.playabilityStatus==="object")o.playabilityStatus.playableInBackground=true;
      if("playableInBackground" in o)o.playableInBackground=true;
      for(var k in o)walk(o[k]);
    })(obj);
    $done({body:JSON.stringify(obj)});
  }catch(e){$done({})}
})();
