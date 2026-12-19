// YouTube Beta：试拦「继续观看」提醒。只改 JSON 请求里的相关字段，二进制原样放行，不保证有效。
(function(){
  try{
    var body=$request.body;
    if(typeof body!=='string'||!body||body.charAt(0)!=='{'){$done({});return;}
    var obj=JSON.parse(body),changed=false;
    function walk(o,d){
      if(!o||typeof o!=='object'||d>30)return;
      Object.keys(o).forEach(function(k){
        var lk=k.toLowerCase();
        if(/continuewatching|continue_watching|idleconfirmation|inactivity|stillwatching/.test(lk)){
          if(typeof o[k]==='boolean'){o[k]=false;changed=true;}
          else if(typeof o[k]==='number'){o[k]=86400000;changed=true;}
          else if(o[k]&&typeof o[k]==='object'){o[k].enabled=false;changed=true;}
        }
        walk(o[k],d+1);
      });
    }
    walk(obj,0);
    // 常见位置补字段，服务端不认会忽略
    if(obj.context&&obj.context.client){obj.context.client.continueWatchingEnabled=false;changed=true;}
    if(obj.playbackContext&&obj.playbackContext.contentPlaybackContext){obj.playbackContext.contentPlaybackContext.continueWatchingEnabled=false;changed=true;}
    $done(changed?{body:JSON.stringify(obj)}:{});
  }catch(e){$done({});}
})();
