if("serviceWorker"in navigator){
  let swRegistered=false;
  const registerSw=()=>{
    if(swRegistered)return;
    swRegistered=true;
    navigator.serviceWorker.register("./sw.js",{scope:"./"}).catch(()=>{});
  };
  const scheduleSw=()=>{
    if(typeof requestIdleCallback==="function"){
      requestIdleCallback(registerSw,{timeout:1200});
    }else{
      setTimeout(registerSw,250);
    }
  };
  if(document.readyState==="complete"){
    scheduleSw();
  }else{
    window.addEventListener("load",scheduleSw,{once:true});
  }
}
(()=>{
  const buttons=Array.from(document.querySelectorAll("[data-install-trigger]"));
  const dialog=document.getElementById("offline-dialog");
  if(!buttons.length||!dialog)return;
  const coreBadge=document.getElementById("offline-core-badge");
  const coreDesc=document.getElementById("offline-core-desc");
  const coreVerify=document.getElementById("offline-core-verify");
  const coreRetry=document.getElementById("offline-core-retry");
  const c2Badge=document.getElementById("offline-c2-badge");
  const c2Desc=document.getElementById("offline-c2-desc");
  const c2Download=document.getElementById("offline-c2-download");
  const c2Delete=document.getElementById("offline-c2-delete");
  const storageLine=document.getElementById("offline-storage-line");
  const persistLine=document.getElementById("offline-persist-line");
  const pwaBadge=document.getElementById("offline-pwa-badge");
  const pwaIntro=document.getElementById("offline-pwa-intro");
  const pwaPromptBtn=document.getElementById("offline-pwa-prompt");
  const inappWarn=document.getElementById("install-inapp-warn");
  const iosSteps=document.getElementById("install-steps-ios");
  const browserSteps=document.getElementById("install-steps-browser");
  const ok=document.getElementById("install-ok");
  const standalone=window.matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;
  const ua=navigator.userAgent||"";
  const isIOS=/iPad|iPhone|iPod/.test(navigator.platform)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
  const isInAppBrowser=Boolean(
    isIOS&&!standalone&&(
      /\b(Telegram|Instagram|FBAN|FBAV|FBIOS|WhatsApp|Line|TikTok|Bytedance|Twitter|LinkedInApp|Snapchat|VkApp|VKClient|OKApp)\b/i.test(ua)||
      (/WebKit/i.test(ua)&&!/Safari/i.test(ua)&&!/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua))
    )
  );
  let deferred=null;
  let installed=standalone;
  let bundleBusy=false;
  let lastC2Res=null;
  let lastPfRes=null;
  let persistedState=null;
  const packSizes={coreFiles:0,coreBytes:0,c2Bytes:0,pfBytes:0,loaded:false};
  const getLang=()=>{const l=(window.__alatauI18n&&window.__alatauI18n.language)||document.documentElement.lang;return l==="en"||l==="kk"?l:"ru";};
  const isEn=()=>getLang()==="en";
  const tr=(ru,en,kk)=>{const l=getLang();return l==="en"?en:l==="kk"?kk:ru;};
  const build=()=>document.querySelector('meta[name="atlas-build"]')?.content||"";
  const fmtMb=(bytes)=>{const v=(Number(bytes)||0)/1048576;const s=v.toFixed(v>=10?1:2);return isEn()?s+" MiB":s.replace(".",",")+" МиБ";};
  function setTextNode(el,text){if(!el)return;const next=String(text??"");if(el.childNodes.length===1&&el.firstChild.nodeType===3){if(el.firstChild.nodeValue!==next)el.firstChild.nodeValue=next;return;}el.textContent=next;}
  for(const el of[coreBadge,c2Badge,pwaBadge,storageLine,persistLine,inappWarn]){if(el&&!el.firstChild)el.appendChild(document.createTextNode(""));}
  function setBadge(el,text,mode){if(!el)return;setTextNode(el,text);el.classList.toggle("is-ready",mode==="ready");el.classList.toggle("is-error",mode==="error");}
  async function sendSwCmd(type,extra={}){
    if(!("serviceWorker"in navigator))return null;
    const reg=await navigator.serviceWorker.ready.catch(()=>null);
    const sw=navigator.serviceWorker.controller||reg?.active;
    if(!sw)return null;
    return new Promise((resolve)=>{
      const requestId=`off-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
      const timer=setTimeout(()=>{navigator.serviceWorker.removeEventListener("message",onMsg);resolve(null);},120000);
      const onMsg=(ev)=>{if(!ev.data||ev.data.requestId!==requestId)return;clearTimeout(timer);navigator.serviceWorker.removeEventListener("message",onMsg);resolve(ev.data);};
      navigator.serviceWorker.addEventListener("message",onMsg);
      sw.postMessage({type,requestId,...extra});
    });
  }
  async function loadPackSizes(){
    if(packSizes.loaded)return;
    const v=build();
    const qs=v?"?v="+encodeURIComponent(v):"";
    try{
      const am=await fetch("./assets-manifest.json"+qs,{cache:"no-cache"}).then((r)=>r.ok?r.json():null);
      if(am&&Array.isArray(am.files)){
        packSizes.coreFiles=am.files.length;
        packSizes.coreBytes=am.files.reduce((s,f)=>s+(Number(f.bytes)||0),0);
      }
    }catch{}
    try{
      const cur=await fetch("./data/cartographia/current.json",{cache:"no-cache"}).then((r)=>r.ok?r.json():null);
      if(cur&&cur.packId){
        const man=await fetch(`./data/cartographia/packs/${encodeURIComponent(cur.packId)}/manifest.json`,{cache:"no-cache"}).then((r)=>r.ok?r.json():null);
        if(man&&man.files&&typeof man.files==="object"){
          packSizes.c2Bytes=Object.values(man.files).reduce((s,f)=>s+(Number(f.bytes)||0),0);
        }
      }
    }catch{}
    try{
      const cur=await fetch("./data/pathfinder/current.json",{cache:"no-cache"}).then((r)=>r.ok?r.json():null);
      if(cur&&cur.packId){
        const man=await fetch(`./data/pathfinder/packs/${encodeURIComponent(cur.packId)}/manifest.json`,{cache:"no-cache"}).then((r)=>r.ok?r.json():null);
        if(man&&man.files&&typeof man.files==="object"){
          packSizes.pfBytes=Object.values(man.files).reduce((s,f)=>s+(Number(f.bytes)||0),0);
        }else if(Number.isFinite(cur.totalBytes)){
          packSizes.pfBytes=cur.totalBytes;
        }
      }
    }catch{}
    if(packSizes.coreBytes||packSizes.c2Bytes||packSizes.pfBytes)packSizes.loaded=true;
    renderDescs();
    renderBundleStatus();
  }
  function renderDescs(){
    if(coreDesc){
      const prefix=packSizes.coreBytes>0?`${fmtMb(packSizes.coreBytes)} · ${packSizes.coreFiles} ${tr("файлов: ","files: ","файл: ")}`:"";
      setTextNode(coreDesc,prefix+tr("3D-рельеф Copernicus DEM, спутник Sentinel-2, 149 объектов, 126 треков и фото.","3D Copernicus DEM terrain, Sentinel-2 satellite, 149 curated places, 126 tracks, and photos.","3D Copernicus DEM рельефі, Sentinel-2 спутнигі, 149 нысан, 126 трек және фото."));
    }
    if(c2Desc){
      const c2b=packSizes.c2Bytes||lastC2Res?.bytes||0;
      const pfb=packSizes.pfBytes||lastPfRes?.bytes||0;
      const tot=c2b+pfb;
      const sizeTxt=tot>0?`${fmtMb(tot)} (${tr("вектор","vector","вектор")} ${fmtMb(c2b)} + ${tr("маршруты","routes","маршруттар")} ${fmtMb(pfb)}) · `:"";
      setTextNode(c2Desc,sizeTxt+tr("Офлайн-доступ к векторным слоям, тропам, каталогу мест и расчёту маршрутов Алматы.","Offline access to vector layers, trails, full catalog, and Almaty route calculation.","Векторлық қабаттарға, соқпақтарға, каталогқа және Алматы маршруттарын есептеуге офлайн қолжетімділік."));
    }
  }
  function renderCoreStatus(data){
    const st=data||window.__atlasOfflineStatus||{status:"loading",ready:false};
    if(st.ready){
      setBadge(coreBadge,tr("Готова офлайн","Ready offline","Офлайн дайын"),"ready");
      if(coreRetry)coreRetry.hidden=true;
    }else if(st.status==="error"||st.status==="timeout"||st.status==="incomplete"){
      setBadge(coreBadge,tr("Требуется проверка","Verification needed","Тексеру қажет"),"error");
      if(coreRetry)coreRetry.hidden=false;
    }else{
      setBadge(coreBadge,tr("Загрузка…","Caching…","Жүктелуде…"),"idle");
      if(coreRetry)coreRetry.hidden=true;
    }
    updateTopButtonState();
  }
  function renderBundleStatus(){
    const c2Ready=Boolean(lastC2Res?.ready);
    const pfReady=Boolean(lastPfRes?.ready);
    const allReady=c2Ready&&pfReady;
    const anyErr=Boolean(lastC2Res?.error||lastPfRes?.error);
    const totalBytes=(packSizes.c2Bytes||lastC2Res?.bytes||0)+(packSizes.pfBytes||lastPfRes?.bytes||0);
    const dlLabel=totalBytes>0?tr(`Скачать · ${fmtMb(totalBytes)}`,`Download · ${fmtMb(totalBytes)}`,`Жүктеу · ${fmtMb(totalBytes)}`):tr("Скачать карту и маршруты","Download map & routes","Карта мен маршруттарды жүктеу");
    if(allReady){
      const realBytes=(Number(lastC2Res?.bytes)||0)+(Number(lastPfRes?.bytes)||0)||totalBytes;
      setBadge(c2Badge,realBytes>0?tr(`Загружен · ${fmtMb(realBytes)}`,`Downloaded · ${fmtMb(realBytes)}`,`Жүктелді · ${fmtMb(realBytes)}`):tr("Загружен","Downloaded","Жүктелді"),"ready");
      if(c2Download){c2Download.hidden=true;c2Download.textContent=dlLabel;}
      if(c2Delete){c2Delete.hidden=false;c2Delete.disabled=bundleBusy;}
    }else if(c2Ready&&!pfReady){
      setBadge(c2Badge,lastPfRes?.error?tr("Ошибка маршрутов","Routes error","Маршрут қатесі"):tr("Нужны маршруты","Routes missing","Маршруттар керек"),"error");
      if(c2Download){c2Download.hidden=false;c2Download.disabled=bundleBusy||!("serviceWorker"in navigator);c2Download.textContent=packSizes.pfBytes?tr(`Докачать маршруты · ${fmtMb(packSizes.pfBytes)}`,`Download routes · ${fmtMb(packSizes.pfBytes)}`,`Маршруттарды жүктеу · ${fmtMb(packSizes.pfBytes)}`):dlLabel;}
      if(c2Delete){c2Delete.hidden=false;c2Delete.disabled=bundleBusy;}
    }else if(!c2Ready&&pfReady){
      setBadge(c2Badge,lastC2Res?.error?tr("Ошибка карты","Map error","Карта қатесі"):tr("Нужна карта","Map missing","Карта керек"),"error");
      if(c2Download){c2Download.hidden=false;c2Download.disabled=bundleBusy||!("serviceWorker"in navigator);c2Download.textContent=packSizes.c2Bytes?tr(`Докачать карту · ${fmtMb(packSizes.c2Bytes)}`,`Download map · ${fmtMb(packSizes.c2Bytes)}`,`Картаны жүктеу · ${fmtMb(packSizes.c2Bytes)}`):dlLabel;}
      if(c2Delete){c2Delete.hidden=false;c2Delete.disabled=bundleBusy;}
    }else if(anyErr){
      setBadge(c2Badge,tr("Ошибка загрузки","Download error","Жүктеу қатесі"),"error");
      if(c2Download){c2Download.hidden=false;c2Download.disabled=bundleBusy||!("serviceWorker"in navigator);c2Download.textContent=dlLabel;}
      if(c2Delete)c2Delete.hidden=!(c2Ready||pfReady);
    }else{
      setBadge(c2Badge,tr("Не загружен","Not downloaded","Жүктелмеген"),"idle");
      if(c2Download){c2Download.hidden=false;c2Download.disabled=bundleBusy||!("serviceWorker"in navigator);c2Download.textContent=dlLabel;}
      if(c2Delete)c2Delete.hidden=true;
    }
    updateTopButtonState();
  }
  function renderC2Status(res){
    if(res!==undefined)lastC2Res=res;
    renderDescs();
    renderBundleStatus();
  }
  function renderPfStatus(res){
    if(res!==undefined)lastPfRes=res;
    renderDescs();
    renderBundleStatus();
  }
  function updateTopButtonState(){
    const coreReady=Boolean(window.__atlasOfflineReady);
    const c2Ready=Boolean(lastC2Res?.ready??window.__alatauCarto?.getState?.().offlineReady);
    const pfReady=Boolean(lastPfRes?.ready);
    const ready=coreReady&&c2Ready&&pfReady;
    for(const button of buttons){
      button.disabled=false;
      button.classList.toggle("installed",ready);
      const use=button.querySelector("use");
      if(use)use.setAttribute("href",ready?"#i-check":"#i-download");
    }
  }
  function renderPersistStatus(){
    if(!persistLine)return;
    if(persistedState===true){
      setTextNode(persistLine,tr("Защита кэша: включена (система не очистит карты автоматически).","Cache protection: enabled (OS won't auto-evict maps).","Кэшті қорғау: қосулы (жүйе карталарды автоматты өшірмейді)."));
      persistLine.classList.add("is-persisted");
      persistLine.hidden=false;
    }else if(persistedState===false){
      setTextNode(persistLine,tr("Защита кэша: не подтверждена — на iOS добавьте сайт на экран «Домой», чтобы снизить риск очистки.","Cache protection: not granted — on iOS, add to Home Screen to reduce eviction risk.","Кэшті қорғау: жүйе растамады — iOS-та тазалану қаупін азайту үшін «Негізгі экранға» қосыңыз."));
      persistLine.classList.remove("is-persisted");
      persistLine.hidden=false;
    }else{
      persistLine.hidden=true;
    }
  }
  async function refreshPersistStatus(){
    if(!navigator.storage||typeof navigator.storage.persisted!=="function"){persistedState=null;renderPersistStatus();return null;}
    try{persistedState=Boolean(await navigator.storage.persisted());renderPersistStatus();return persistedState;}catch{persistedState=null;renderPersistStatus();return null;}
  }
  async function requestPersistentStorage(){
    if(!navigator.storage||typeof navigator.storage.persist!=="function")return null;
    try{
      const granted=Boolean(await navigator.storage.persist());
      persistedState=granted;
      renderPersistStatus();
      return granted;
    }catch{
      return refreshPersistStatus();
    }
  }
  function renderPwaSection(){
    if(pwaBadge)pwaBadge.hidden=!installed;
    if(pwaIntro)pwaIntro.hidden=installed;
    if(inappWarn){
      inappWarn.hidden=!isInAppBrowser||installed;
      if(isInAppBrowser&&!installed){
        setTextNode(inappWarn,tr("Вы открыли карту во встроенном браузере (Telegram, Instagram и т. д.). Откройте эту ссылку в Safari, чтобы установить приложение на экран «Домой».","You opened this map in an in-app browser (Telegram, Instagram, etc.). Open this link in Safari to install it to your Home Screen.","Сіз картаны кірістірілген браузерде (Telegram, Instagram т.б.) аштыңыз. Қолданбаны «Негізгі экранға» орнату үшін бұл сілтемені Safari-да ашыңыз."));
      }
    }
    if(installed){
      if(pwaPromptBtn)pwaPromptBtn.hidden=true;
      if(iosSteps)iosSteps.hidden=true;
      if(browserSteps)browserSteps.hidden=true;
    }else if(deferred){
      if(pwaPromptBtn)pwaPromptBtn.hidden=false;
      if(iosSteps)iosSteps.hidden=true;
      if(browserSteps)browserSteps.hidden=true;
    }else{
      if(pwaPromptBtn)pwaPromptBtn.hidden=true;
      if(iosSteps)iosSteps.hidden=!isIOS;
      if(browserSteps)browserSteps.hidden=isIOS;
    }
    if(pwaBadge)setTextNode(pwaBadge,tr("Установлено","Installed","Орнатылған"));
  }
  async function refreshStorageEstimate(){
    if(!storageLine||!navigator.storage||typeof navigator.storage.estimate!=="function"){if(storageLine)storageLine.hidden=true;return;}
    try{
      const est=await navigator.storage.estimate();
      if(typeof est.usage==="number"&&typeof est.quota==="number"&&est.quota>0){
        const usedMb=(est.usage/1048576).toFixed(1);
        const quotaMb=Math.round(est.quota/1048576).toLocaleString(isEn()?"en-US":"ru-RU");
        setTextNode(storageLine,tr(`Хранилище браузера: занято ${usedMb.replace(".",",")} МиБ из ${quotaMb} МиБ`,`Browser storage: ${usedMb} MiB used of ${quotaMb} MiB`,`Браузер жады: ${quotaMb} МиБ-тан ${usedMb.replace(".",",")} МиБ бос емес`));
        storageLine.hidden=false;
      }
    }catch{storageLine.hidden=true;}
  }
  async function refreshBundleStatuses(){
    const[c2,pf]=await Promise.all([
      sendSwCmd("atlas:c2-status").catch(()=>null),
      sendSwCmd("atlas:pf-status").catch(()=>null)
    ]);
    if(c2)lastC2Res=c2;
    if(pf)lastPfRes=pf;
    renderDescs();
    renderBundleStatus();
    return{c2,pf};
  }
  async function refreshDialog(forceAsync=false){
    renderDescs();
    renderCoreStatus();
    renderBundleStatus();
    renderPersistStatus();
    renderPwaSection();
    if(!forceAsync&&!dialog.open)return;
    loadPackSizes().catch(()=>{});
    refreshStorageEstimate().catch(()=>{});
    refreshPersistStatus().catch(()=>{});
    if(window.__alatauOffline&&typeof window.__alatauOffline.status==="function"){
      window.__alatauOffline.status().then(renderCoreStatus).catch(()=>{});
    }
    refreshBundleStatuses().catch(()=>{});
  }
  function openOfflineDialog(){refreshDialog(true);if(!dialog.open)dialog.showModal();}
  for(const button of buttons){button.addEventListener("click",openOfflineDialog);}
  if(coreVerify){
    coreVerify.addEventListener("click",async()=>{
      if(!window.__alatauOffline)return;
      coreVerify.disabled=true;
      setBadge(coreBadge,tr("Проверка…","Verifying…","Тексеру…"),"idle");
      const res=await window.__alatauOffline.verify().catch(()=>null);
      renderCoreStatus(res);
      coreVerify.disabled=false;
    });
  }
  if(coreRetry){
    coreRetry.addEventListener("click",async()=>{
      if(!window.__alatauOffline)return;
      if(!navigator.onLine){
        setBadge(coreBadge,tr("Нет сети — нужно подключение","No network — connection required","Желі жоқ — қосылым қажет"),"error");
        window.__alatauAtlasBridge?.showToast?.(tr("Нет сети — нужно подключение к интернету.","No network — internet connection required.","Желі жоқ — интернет қосылымы қажет."));
        return;
      }
      coreRetry.disabled=true;
      setBadge(coreBadge,tr("Повтор…","Retrying…","Қайталау…"),"idle");
      requestPersistentStorage().catch(()=>{});
      const res=await window.__alatauOffline.retry().catch(()=>null);
      renderCoreStatus(res);
      coreRetry.disabled=false;
    });
  }
  if(c2Download){
    c2Download.addEventListener("click",async()=>{
      if(bundleBusy||!("serviceWorker"in navigator))return;
      if(!navigator.onLine){
        setBadge(c2Badge,tr("Нет сети — нужно подключение","No network — connection required","Желі жоқ — қосылым қажет"),"error");
        window.__alatauAtlasBridge?.showToast?.(tr("Нет сети — нужно подключение для скачивания.","No network — connection required to download.","Желі жоқ — жүктеу үшін қосылым қажет."));
        return;
      }
      bundleBusy=true;
      c2Download.disabled=true;
      requestPersistentStorage().catch(()=>{});
      if(!window.__atlasOfflineReady){
        sendSwCmd("atlas:prepare-offline").catch(()=>{});
      }
      let c2Err=null;
      let pfErr=null;
      if(!lastC2Res?.ready){
        setBadge(c2Badge,tr("1/2 Векторная карта…","1/2 Vector map…","1/2 Векторлық карта…"),"idle");
        const c2Res=await sendSwCmd("atlas:c2-download").catch(()=>null);
        if(c2Res){lastC2Res=c2Res;c2Err=c2Res.error||null;}else{c2Err="SW unavailable";lastC2Res={...(lastC2Res||{}),ready:false,error:c2Err};}
      }
      if(!lastPfRes?.ready){
        setBadge(c2Badge,tr("2/2 Маршруты и тропы…","2/2 Routes & trails…","2/2 Маршруттар мен соқпақтар…"),"idle");
        const pfRes=await sendSwCmd("atlas:pf-download").catch(()=>null);
        if(pfRes){lastPfRes=pfRes;pfErr=pfRes.error||null;}else{pfErr="SW unavailable";lastPfRes={...(lastPfRes||{}),ready:false,error:pfErr};}
      }
      bundleBusy=false;
      const refreshed=await refreshBundleStatuses().catch(()=>null);
      if(c2Err&&!refreshed?.c2?.ready)lastC2Res={...(lastC2Res||{}),error:c2Err};
      if(pfErr&&!refreshed?.pf?.ready)lastPfRes={...(lastPfRes||{}),error:pfErr};
      if(c2Err||pfErr)renderBundleStatus();
      window.__alatauCarto?.refreshOfflineStatus?.().catch(()=>{});
      refreshStorageEstimate().catch(()=>{});
      refreshPersistStatus().catch(()=>{});
    });
  }
  if(c2Delete){
    c2Delete.addEventListener("click",async()=>{
      if(bundleBusy||!("serviceWorker"in navigator))return;
      bundleBusy=true;
      c2Delete.disabled=true;
      await sendSwCmd("atlas:c2-delete").catch(()=>null);
      await sendSwCmd("atlas:pf-delete").catch(()=>null);
      bundleBusy=false;
      await refreshBundleStatuses().catch(()=>{});
      window.__alatauCarto?.refreshOfflineStatus?.().catch(()=>{});
      refreshStorageEstimate().catch(()=>{});
    });
  }
  if(pwaPromptBtn){
    pwaPromptBtn.addEventListener("click",()=>{
      if(!deferred)return;
      const pending=deferred;deferred=null;
      try{
        const choice=pending.prompt();
        if(choice&&typeof choice.then==="function"){
          choice.then((result)=>{if(result&&result.outcome==="accepted"){installed=true;renderPwaSection();updateTopButtonState();}}).catch(()=>{});
        }
      }catch{renderPwaSection();}
    });
  }
  if(ok)ok.addEventListener("click",()=>dialog.close());
  window.addEventListener("beforeinstallprompt",(event)=>{event.preventDefault();deferred=event;renderPwaSection();});
  window.addEventListener("appinstalled",()=>{installed=true;renderPwaSection();updateTopButtonState();});
  window.addEventListener("atlas:offline-status",(ev)=>renderCoreStatus(ev.detail));
  window.addEventListener("atlas:c2-status-changed",(ev)=>renderC2Status(ev.detail));
  window.addEventListener("atlas:pf-status-changed",(ev)=>renderPfStatus(ev.detail));
  window.addEventListener("online",()=>{loadPackSizes().catch(()=>{});renderBundleStatus();renderCoreStatus();});
  window.addEventListener("offline",()=>{renderBundleStatus();renderCoreStatus();});
  window.__alatauStoragePersist=requestPersistentStorage;
  window.__alatauOfflineDialog=Object.freeze({open:openOfflineDialog,refresh:refreshDialog,});
  if(standalone)updateTopButtonState();
  if("serviceWorker"in navigator){refreshBundleStatuses().catch(()=>{});}
})();
