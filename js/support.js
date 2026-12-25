(()=>{
  const copySupport=document.getElementById("support-copy");
  const supportDialog=document.getElementById("support-dialog");
  const supportOpen=document.getElementById("support-open");
  const mobileSupport=document.getElementById("mobile-support");
  if(!copySupport||!supportDialog)return;

  const VISIT_KEY="alatau_visit_count";
  const NUDGE_DELAY_MS=15000;
  const COPIED_RESET_MS=2000;

  const getLang=()=>{const l=(window.__alatauI18n&&window.__alatauI18n.language)||document.documentElement.lang;return l==="en"||l==="kk"?l:"ru";};
  const isEn=()=>getLang()==="en";
  let copyTimer=0;
  let nudgeTimer=0;
  let nudgeScheduled=false;
  let copyState="idle";
  let dialogOpenedThisSession=false;
  let nudgeEl=null;

  const TEXT={
    ru:{
      openTip:"Поддержать проект",
      title:"Поддержать проект",
      close:"Закрыть",
      lead:"Делаю эту 3D-карту один, без рекламы и платных подписок. Если она помогла в походе или просто понравилась — можно закинуть на чай или оплату серверов.",
      numLabel:"Номер карты Kaspi Gold",
      copy:"Скопировать номер карты",
      copied:"Скопировано ✓",
      copiedNote:"Номер скопирован в буфер обмена",
      manualNote:"Номер выделен — скопируйте вручную",
      hints:"500 ₸ — чай на привале · 1500 ₸ — хостинг и развитие",
      nudgeTitle:"Нравится Alatau Atlas?",
      nudgeBody:"Делаю карту один и без рекламы. Буду рад поддержке на чай или хостинг.",
      nudgeCta:"Поддержать",
      nudgeLater:"Позже",
      nudgeClose:"Закрыть предложение"
    },
    en:{
      openTip:"Support the project",
      title:"Support the project",
      close:"Close",
      lead:"I build this 3D map solo, with no ads or paid subscriptions. If it helped on a hike or you just enjoyed it, you can chip in for tea or hosting.",
      numLabel:"Kaspi Gold card number",
      copy:"Copy card number",
      copied:"Copied ✓",
      copiedNote:"Card number copied to clipboard",
      manualNote:"Number selected — copy it manually",
      hints:"500 ₸ — trail tea · 1500 ₸ — hosting & development",
      nudgeTitle:"Enjoying Alatau Atlas?",
      nudgeBody:"Built solo with no ads. Any support helps cover tea and hosting.",
      nudgeCta:"Support",
      nudgeLater:"Later",
      nudgeClose:"Dismiss prompt"
    },
    kk:{
      openTip:"Жобаны қолдау",
      title:"Жобаны қолдау",
      close:"Жабу",
      lead:"Бұл 3D-картаны жарнамасыз және ақылы жазылымсыз жалғыз жасаймын. Егер жорықта көмектескен болса немесе ұнаса — шайға немесе сервер ақысына қолдау білдіре аласыз.",
      numLabel:"Kaspi Gold карта нөмірі",
      copy:"Карта нөмірін көшіру",
      copied:"Көшірілді ✓",
      copiedNote:"Нөмір алмасу буферіне көшірілді",
      manualNote:"Нөмір белгіленді — қолмен көшіріңіз",
      hints:"500 ₸ — жорықтағы шай · 1500 ₸ — хостинг және дамыту",
      nudgeTitle:"Alatau Atlas ұнай ма?",
      nudgeBody:"Картаны жарнамасыз жалғыз жасаймын. Шайға немесе хостингке кез келген қолдау қуантады.",
      nudgeCta:"Қолдау",
      nudgeLater:"Кейінірек",
      nudgeClose:"Ұсынысты жабу"
    }
  };

  function getText(){const l=getLang();return TEXT[l]||TEXT.ru;}

  function syncSupportText(){
    const t=getText();
    const titleEl=document.getElementById("support-title");
    const closeEl=document.getElementById("support-close");
    const leadEl=document.getElementById("support-lead");
    const numLabelEl=document.getElementById("support-number-label");
    const hintsEl=document.getElementById("support-hints");
    const status=document.getElementById("support-status");

    if(titleEl)titleEl.textContent=t.title;
    if(closeEl)closeEl.setAttribute("aria-label",t.close);
    if(leadEl)leadEl.textContent=t.lead;
    if(numLabelEl)numLabelEl.textContent=t.numLabel;
    if(hintsEl)hintsEl.textContent=t.hints;
    if(supportOpen){
      supportOpen.setAttribute("aria-label",t.openTip);
      supportOpen.setAttribute("title",t.openTip);
      supportOpen.setAttribute("data-tooltip",t.openTip);
    }

    if(copyState==="copied"){
      copySupport.textContent=t.copied;
      copySupport.classList.add("is-copied");
      if(status)status.textContent=t.copiedNote;
    }else if(copyState==="manual"){
      copySupport.textContent=t.copy;
      copySupport.classList.remove("is-copied");
      if(status)status.textContent=t.manualNote;
    }else{
      copySupport.textContent=t.copy;
      copySupport.classList.remove("is-copied");
      if(status)status.textContent="";
    }

    if(nudgeEl){
      const nt=nudgeEl.querySelector(".support-nudge-title");
      const nb=nudgeEl.querySelector(".support-nudge-body");
      const nc=nudgeEl.querySelector(".support-nudge-cta");
      const nl=nudgeEl.querySelector(".support-nudge-later");
      const nx=nudgeEl.querySelector(".support-nudge-close");
      if(nt)nt.textContent=t.nudgeTitle;
      if(nb)nb.textContent=t.nudgeBody;
      if(nc)nc.textContent=t.nudgeCta;
      if(nl)nl.textContent=t.nudgeLater;
      if(nx)nx.setAttribute("aria-label",t.nudgeClose);
    }
  }

  function dismissNudge(){
    clearTimeout(nudgeTimer);
    nudgeTimer=0;
    if(!nudgeEl)return;
    const el=nudgeEl;
    nudgeEl=null;
    el.classList.remove("is-visible");
    setTimeout(()=>{el.remove();},240);
  }

  function openSupport(){
    dialogOpenedThisSession=true;
    dismissNudge();
    copyState="idle";
    syncSupportText();
    if(!supportDialog.open)supportDialog.showModal();
  }

  copySupport.addEventListener("click",async()=>{
    const field=document.getElementById("support-number");
    if(!field)return;
    clearTimeout(copyTimer);
    const raw=field.value.replace(/\s+/g,"");
    try{
      if(navigator.clipboard&&typeof navigator.clipboard.writeText==="function"){
        await navigator.clipboard.writeText(raw);
      }else{
        throw new Error("clipboard unavailable");
      }
      copyState="copied";
      syncSupportText();
      copyTimer=setTimeout(()=>{copyState="idle";syncSupportText();},COPIED_RESET_MS);
    }catch{
      field.focus();
      field.select();
      copyState="manual";
      syncSupportText();
    }
  });

  if(supportOpen)supportOpen.addEventListener("click",openSupport);
  if(mobileSupport)mobileSupport.addEventListener("click",openSupport);

  supportDialog.addEventListener("click",(e)=>{
    if(e.target===supportDialog){
      const r=supportDialog.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom){
        supportDialog.close();
      }
    }
  });

  supportDialog.addEventListener("close",()=>{
    clearTimeout(copyTimer);
    copyState="idle";
    syncSupportText();
  });

  function incrementVisitCount(){
    try{
      const prev=Number.parseInt(localStorage.getItem(VISIT_KEY)||"0",10);
      const next=(Number.isFinite(prev)&&prev>0?prev:0)+1;
      localStorage.setItem(VISIT_KEY,String(next));
      return next;
    }catch{
      return 0;
    }
  }

  function scheduleNudgeAfterWelcome(){
    if(nudgeScheduled||dialogOpenedThisSession)return;
    const welcome=document.getElementById("welcome");
    const startTimer=()=>{
      if(nudgeScheduled||dialogOpenedThisSession)return;
      nudgeScheduled=true;
      nudgeTimer=setTimeout(showNudge,NUDGE_DELAY_MS);
    };
    if(welcome&&welcome.open){
      welcome.addEventListener("close",startTimer,{once:true});
    }else{
      startTimer();
    }
  }

  function showNudge(){
    if(dialogOpenedThisSession||nudgeEl)return;
    if(document.querySelector("dialog[open]")){
      nudgeTimer=setTimeout(showNudge,2500);
      return;
    }
    const t=getText();
    const wrap=document.createElement("aside");
    wrap.id="support-nudge";
    wrap.className="support-nudge";
    wrap.setAttribute("role","status");
    wrap.setAttribute("aria-live","polite");
    wrap.setAttribute("data-i18n-ignore","");

    const closeBtn=document.createElement("button");
    closeBtn.type="button";
    closeBtn.className="support-nudge-close";
    closeBtn.setAttribute("aria-label",t.nudgeClose);
    closeBtn.textContent="×";

    const textBox=document.createElement("div");
    textBox.className="support-nudge-text";

    const title=document.createElement("strong");
    title.className="support-nudge-title";
    title.textContent=t.nudgeTitle;

    const body=document.createElement("p");
    body.className="support-nudge-body";
    body.textContent=t.nudgeBody;

    textBox.append(title,body);

    const actions=document.createElement("div");
    actions.className="support-nudge-actions";

    const cta=document.createElement("button");
    cta.type="button";
    cta.className="support-nudge-cta";
    cta.textContent=t.nudgeCta;

    const later=document.createElement("button");
    later.type="button";
    later.className="support-nudge-later";
    later.textContent=t.nudgeLater;

    actions.append(cta,later);
    wrap.append(closeBtn,textBox,actions);

    closeBtn.addEventListener("click",dismissNudge);
    later.addEventListener("click",dismissNudge);
    cta.addEventListener("click",openSupport);

    document.body.append(wrap);
    nudgeEl=wrap;
    requestAnimationFrame(()=>{
      if(nudgeEl===wrap)wrap.classList.add("is-visible");
    });
  }

  syncSupportText();

  const visitCount=incrementVisitCount();
  if(visitCount>0&&visitCount%2===1){
    scheduleNudgeAfterWelcome();
  }

  window.__alatauSupport=Object.freeze({
    refresh:syncSupportText,
    open:openSupport,
    getVisitCount:()=>visitCount,
    resetVisits:()=>{try{localStorage.removeItem(VISIT_KEY);}catch{}},
    _showNudgeNow:showNudge
  });
})();
