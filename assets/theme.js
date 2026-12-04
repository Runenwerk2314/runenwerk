/* Colour themes ("skins"). Loaded in <head> so the saved skin applies before the first paint. Stored per browser in localStorage runenwerk.skin. */
(function(){
  const SKINS=[
    {id:"gold", name:"Rune Gold", note:"The original. Follows your system light or dark mode.", sw:["#15130f","#1e1b16","#e0a040"]},
    {id:"water", name:"Water", note:"Deep night blue with a turquoise accent.", sw:["#0b1320","#111b2a","#3fc6d9"]},
    {id:"fire", name:"Fire", note:"Dark ember brown with an orange glow.", sw:["#190e0b","#231411","#ff8a3d"]},
    {id:"wind", name:"Wind", note:"Light parchment with a leaf green accent.", sw:["#eef0e2","#f9faf1","#4b6a14"]},
    {id:"lightdark", name:"Light & Dark", note:"Near black with a violet accent.", sw:["#0d0b12","#16131e","#a47cf0"]}
  ];
  const root=document.documentElement;
  const get=()=>{ try{ return localStorage.getItem("runenwerk.skin")||"gold"; }catch(e){ return "gold"; } };
  const apply=id=>{ if(!SKINS.some(s=>s.id===id)) id="gold"; if(id==="gold") root.removeAttribute("data-skin"); else root.setAttribute("data-skin",id); return id; };
  apply(get());
  const sw=s=>'<span class="skinsw" aria-hidden="true">'+s.sw.map(c=>'<i style="background:'+c+'"></i>').join("")+'</span>';
  function build(){
    const acct=document.querySelector(".acct"); if(!acct||document.getElementById("skinBtn")) return;
    const box=document.createElement("div"); box.className="skinpick";
    box.innerHTML='<button class="btn" id="skinBtn" type="button" aria-haspopup="true" aria-expanded="false" title="Colour theme"></button><div class="skinmenu" id="skinMenu" role="menu" hidden></div>';
    acct.insertBefore(box, acct.firstChild);
    const btn=box.querySelector("#skinBtn"), menu=box.querySelector("#skinMenu");
    const render=()=>{ const cur=apply(get()), s=SKINS.find(x=>x.id===cur);
      btn.innerHTML=sw(s)+'Theme';
      menu.innerHTML=SKINS.map(x=>'<button type="button" role="menuitemradio" data-skin="'+x.id+'" aria-checked="'+(x.id===cur)+'">'+sw(x)+'<span><b>'+x.name+'</b><small>'+x.note+'</small></span></button>').join(""); };
    const open=v=>{ menu.hidden=!v; btn.setAttribute("aria-expanded",String(v)); };
    btn.addEventListener("click",e=>{ e.stopPropagation(); open(menu.hidden); });
    menu.addEventListener("click",e=>{ const b=e.target.closest("[data-skin]"); if(!b) return; try{ localStorage.setItem("runenwerk.skin",b.dataset.skin); }catch(err){} render(); });
    document.addEventListener("click",e=>{ if(!box.contains(e.target)) open(false); });
    document.addEventListener("keydown",e=>{ if(e.key==="Escape") open(false); });
    render();
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",build); else build();
})();
