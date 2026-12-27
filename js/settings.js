"use strict";
/* ============================================================
   SETTINGS
   ============================================================ */
function fillSettings(){
  $("setTitle").value=settings.title; $("setName").value=settings.name; $("setAddr").value=settings.addr;
  $("setGst").value=settings.gst; $("setBankName").value=settings.bankName; $("setBank").value=settings.bank;
  $("setBranch").value=settings.branch; $("setAcc").value=settings.acc; $("setIfsc").value=settings.ifsc;
  $("setFY").value=settings.fy;
  $("brandName").textContent=settings.name||"Billing";
  const bl=$("brandLogo");
  if(settings.logo){bl.src=settings.logo;bl.style.display="block";}
  else{bl.style.display="none";}
  if(settings.logo){$("setLogoPrev").src=settings.logo;$("setLogoPrev").style.display="inline-block";$("setLogoClear").style.display="inline-block";}
  else{$("setLogoPrev").style.display="none";$("setLogoClear").style.display="none";}
  if(settings.seal){$("setSealPrev").src=settings.seal;$("setSealPrev").style.display="inline-block";$("setSealClear").style.display="inline-block";}
  else{$("setSealPrev").style.display="none";$("setSealClear").style.display="none";}
  if(settings.sign){$("setSignPrev").src=settings.sign;$("setSignPrev").style.display="inline-block";$("setSignClear").style.display="inline-block";}
  else{$("setSignPrev").style.display="none";$("setSignClear").style.display="none";}
}
$("saveSettingsBtn").addEventListener("click",()=>{
  Object.assign(settings,{
    title:$("setTitle").value,name:$("setName").value,addr:$("setAddr").value,gst:$("setGst").value,
    bankName:$("setBankName").value,bank:$("setBank").value,branch:$("setBranch").value,
    acc:$("setAcc").value,ifsc:$("setIfsc").value,fy:$("setFY").value
  });
  save(LS.settings,settings); fillSettings(); toast("Settings saved");
  saveSharedSettingsToSupabase();
});
/* Images are stored as data URLs in localStorage (~5MB limit), so shrink large ones to max 600px. */
function readImageFile(f,done){
  const r=new FileReader();
  r.onload=()=>{
    const img=new Image();
    img.onload=()=>{
      const k=Math.min(1,600/Math.max(img.width,img.height));
      if(k===1){done(r.result);return;}
      const c=document.createElement("canvas");
      c.width=Math.round(img.width*k); c.height=Math.round(img.height*k);
      c.getContext("2d").drawImage(img,0,0,c.width,c.height);
      done(c.toDataURL("image/png"));
    };
    img.onerror=()=>done(r.result);
    img.src=r.result;
  };
  r.readAsDataURL(f);
}
/* Signature photos: remove the paper background (→ transparent, prints as white, lets the seal show
   through), darken the ink and crop tight around the strokes. */
function cleanSignature(url,done){
  const img=new Image();
  img.onload=()=>{
    const c=document.createElement("canvas"); c.width=img.width; c.height=img.height;
    const x=c.getContext("2d"); x.drawImage(img,0,0);
    const id=x.getImageData(0,0,c.width,c.height), d=id.data, n=c.width*c.height;
    const lum=new Float32Array(n);
    for(let i=0;i<n;i++){const p=i*4; lum[i]=d[p+3]<10?255:0.299*d[p]+0.587*d[p+1]+0.114*d[p+2];}
    // paper brightness = 85th percentile, so uneven lighting/grey photos still count as background
    const bg=Float32Array.from(lum).sort()[Math.floor(n*0.85)];
    let minX=c.width,minY=c.height,maxX=-1,maxY=-1;
    for(let i=0;i<n;i++){
      const p=i*4, a=Math.max(0,Math.min(1,(bg-30-lum[i])/60));
      if(a<=0){d[p+3]=0;continue;}
      d[p]*=0.55; d[p+1]*=0.55; d[p+2]*=0.55; d[p+3]=Math.round(255*a);
      const px=i%c.width, py=(i/c.width)|0;
      if(px<minX)minX=px; if(px>maxX)maxX=px; if(py<minY)minY=py; if(py>maxY)maxY=py;
    }
    if(maxX<0){done(url);return;} // nothing detected — keep original
    x.putImageData(id,0,0);
    const pad=4; minX=Math.max(0,minX-pad); minY=Math.max(0,minY-pad);
    maxX=Math.min(c.width-1,maxX+pad); maxY=Math.min(c.height-1,maxY+pad);
    const o=document.createElement("canvas"); o.width=maxX-minX+1; o.height=maxY-minY+1;
    o.getContext("2d").drawImage(c,minX,minY,o.width,o.height,0,0,o.width,o.height);
    done(o.toDataURL("image/png"));
  };
  img.onerror=()=>done(url);
  img.src=url;
}
/* Logo/seal: make the background colour (sampled from the image border) transparent, keeping the
   artwork's own colours, then crop tight. flood=true only clears background connected to the border
   (safe for logos); flood=false clears it everywhere (seals: the paper inside the stamp ring too). */
function removeBackground(url,done,flood){
  const img=new Image();
  img.onload=()=>{
    const w=img.width,h=img.height;
    const c=document.createElement("canvas"); c.width=w; c.height=h;
    const x=c.getContext("2d"); x.drawImage(img,0,0);
    const id=x.getImageData(0,0,w,h), d=id.data;
    const border=[];
    for(let px=0;px<w;px++){border.push(px,(h-1)*w+px);}
    for(let py=1;py<h-1;py++){border.push(py*w,py*w+w-1);}
    const opaque=border.filter(i=>d[i*4+3]>=10);
    if(opaque.length<border.length/2){done(url);return;} // already transparent
    const med=k=>opaque.map(i=>d[i*4+k]).sort((a,b)=>a-b)[opaque.length>>1];
    const bg=[med(0),med(1),med(2)];
    const LO=30,HI=70; // colour distance: <=LO fully background, >=HI fully kept, soft edge between
    const dist=p=>Math.max(Math.abs(d[p]-bg[0]),Math.abs(d[p+1]-bg[1]),Math.abs(d[p+2]-bg[2]));
    const clear=i=>{
      const p=i*4, a=Math.max(0,Math.min(1,(dist(p)-LO)/(HI-LO)));
      if(a<1&&a>0){for(let k=0;k<3;k++) d[p+k]=Math.max(0,Math.min(255,(d[p+k]-bg[k]*(1-a))/a));} // un-blend the edge
      d[p+3]=Math.round(d[p+3]*a);
    };
    if(flood){
      const seen=new Uint8Array(w*h), stack=[];
      border.forEach(i=>{if(dist(i*4)<HI){seen[i]=1;stack.push(i);}});
      while(stack.length){
        const i=stack.pop(), px=i%w;
        clear(i);
        [px>0?i-1:-1,px<w-1?i+1:-1,i-w,i+w].forEach(j=>{
          if(j>=0&&j<w*h&&!seen[j]&&dist(j*4)<HI){seen[j]=1;stack.push(j);}
        });
      }
    }else{
      for(let i=0;i<w*h;i++) if(dist(i*4)<HI) clear(i);
    }
    let minX=w,minY=h,maxX=-1,maxY=-1;
    for(let i=0;i<w*h;i++) if(d[i*4+3]>10){
      const px=i%w,py=(i/w)|0;
      if(px<minX)minX=px; if(px>maxX)maxX=px; if(py<minY)minY=py; if(py>maxY)maxY=py;
    }
    if(maxX<0){done(url);return;} // everything matched the background — keep original
    x.putImageData(id,0,0);
    const pad=2; minX=Math.max(0,minX-pad); minY=Math.max(0,minY-pad);
    maxX=Math.min(w-1,maxX+pad); maxY=Math.min(h-1,maxY+pad);
    const o=document.createElement("canvas"); o.width=maxX-minX+1; o.height=maxY-minY+1;
    o.getContext("2d").drawImage(c,minX,minY,o.width,o.height,0,0,o.width,o.height);
    done(o.toDataURL("image/png"));
  };
  img.onerror=()=>done(url);
  img.src=url;
}
const cleanLogo=(url,done)=>removeBackground(url,done,true);
const cleanSeal=(url,done)=>removeBackground(url,done,false);
/* Logos/seals uploaded before background removal existed: clean them once. */
function cleanStoredImages(){
  if(settings.bgCleaned) return;
  const jobs=[["logo",cleanLogo],["seal",cleanSeal]].filter(([k])=>settings[k]);
  let left=jobs.length;
  const finish=()=>{settings.bgCleaned=1;try{save(LS.settings,settings);}catch(e){} fillSettings();};
  if(!left){finish();return;}
  jobs.forEach(([k,fn])=>fn(settings[k],url=>{settings[k]=url;if(--left===0)finish();}));
}
function wireImageSetting(key,fileId,clearId,label,process){
  $(fileId).addEventListener("change",e=>{
    const f=e.target.files[0]; if(!f)return;
    readImageFile(f,raw=>(process||((u,cb)=>cb(u)))(raw,url=>{
      settings[key]=url;
      try{save(LS.settings,settings);}catch(err){settings[key]="";toast(label+" image too large — try a smaller file");return;}
      fillSettings();toast(label+" added");
      saveSharedSettingsToSupabase();
    }));
    e.target.value="";
  });
  $(clearId).addEventListener("click",()=>{settings[key]="";save(LS.settings,settings);fillSettings();toast(label+" removed");saveSharedSettingsToSupabase();});
}
wireImageSetting("logo","setLogoFile","setLogoClear","Logo",cleanLogo);
wireImageSetting("seal","setSealFile","setSealClear","Seal",cleanSeal);
wireImageSetting("sign","setSignFile","setSignClear","Signature",cleanSignature);

/* ---------- Backup export / import ---------- */
$("exportBtn").addEventListener("click",()=>{
  const data=JSON.stringify({settings,customers,bills,_v:1},null,2);
  const blob=new Blob([data],{type:"application/json"});
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);
  a.download="billing-backup-"+todayISO()+".json";
  a.click(); URL.revokeObjectURL(a.href);
  if(bills.length) downloadBillsCsv();
  toast("Backup downloaded");
});

/* Bills as a table (CSV, opens in Excel) — one row per bill. */
function downloadBillsCsv(){
  const cell=v=>{const s=String(v==null?"":v);return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
  const num=v=>(Number(v)||0).toFixed(2);
  const taxAmt=(t,label)=>t.l1===label?t.t1:t.l2===label?t.t2:0;
  const head=["Invoice No","FY","Date","Customer","Address","GSTIN","Vehicle Nos","Particulars",
    "Subtotal","CGST","SGST","IGST","Coolie","Discount","Round Off","Grand Total"];
  const rows=bills.map(b=>{
    const t=b.totals||{}, items=b.items||[], c=b.cust||{};
    return [b.invNo,b.fy,b.date,c.name,c.addr,c.gst,
      items.map(i=>i.veh).filter(Boolean).join(" / "),
      items.map(i=>i.part).filter(Boolean).join(" / "),
      num(t.sub),num(taxAmt(t,"CGST")),num(taxAmt(t,"SGST")),num(taxAmt(t,"IGST")),
      num(t.carrying),num(t.discount),num(t.round),num(t.grand)];
  });
  const csv="﻿"+[head,...rows].map(r=>r.map(cell).join(",")).join("\r\n");
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  a.download="billing-bills-"+todayISO()+".csv";
  a.click(); URL.revokeObjectURL(a.href);
}

/* Danger zone: deletes data from Supabase first, then this browser (so auto-sync can't re-upload it).
   Settings and Supabase backups are kept. */
async function resetData(includeCustomers){
  const sup=getSupabaseClient();
  if(sup){
    const tables=includeCustomers?['bills','customers']:['bills'];
    for(const t of tables){
      try{
        const res=await sup.from(t).delete().neq('id','');
        if(res.error){toast('Supabase reset failed ('+t+'): '+res.error.message);console.error(res.error);return;}
      }catch(err){toast('Supabase reset error ('+t+'): '+(err.message||err));console.error(err);return;}
    }
  }
  bills=[]; save(LS.bills,bills);
  supabaseBillsPage=0; supabaseBillsHasMore=false;
  if(includeCustomers){
    customers=[]; save(LS.customers,customers);
    supabaseCustomersPage=0; supabaseCustomersHasMore=false;
    renderCustomers(); refreshCustPicker();
  }
  updateLoadMoreButtons(); renderBills(); newBill();
  const what=includeCustomers?"Bills and customers":"Bills";
  toast(what+" reset"+(sup?" (browser + Supabase)":" (browser only)"));
}
function confirmReset(message){
  if(!confirm(message+"\n\nThis cannot be undone. Export a backup first if you need the data."))return false;
  const typed=prompt('Type RESET to confirm');
  if((typed||"").trim().toUpperCase()!=="RESET"){toast("Reset cancelled");return false;}
  return true;
}
$("resetBillsBtn").addEventListener("click",()=>{
  if(confirmReset("Delete ALL "+bills.length+" bills from this browser and Supabase?\nCustomers will be kept.")) resetData(false);
});
$("resetAllBtn").addEventListener("click",()=>{
  if(confirmReset("Delete ALL "+bills.length+" bills and "+customers.length+" customers from this browser and Supabase?")) resetData(true);
});
$("importBtn").addEventListener("click",()=>$("importFile").click());
$("importFile").addEventListener("change",e=>{
  const f=e.target.files[0]; if(!f)return;
  const r=new FileReader();
  r.onload=()=>{
    try{
      const d=JSON.parse(r.result);
      if(!confirm("Importing will REPLACE current data with the backup. Continue?"))return;
      settings=Object.assign({},DEFAULT_SETTINGS,d.settings||{});
      customers=markUnsynced(d.customers||[]); bills=markUnsynced(d.bills||[]);
      save(LS.settings,settings);save(LS.customers,customers);save(LS.bills,bills);
      fillSettings();cleanStoredImages();refreshCustPicker();newBill();toast("Backup imported");
    }catch(err){alert("Could not read backup file: "+err.message);}
  };
  r.readAsText(f);
});

/* ---------------- Supabase sync helpers ---------------- */
