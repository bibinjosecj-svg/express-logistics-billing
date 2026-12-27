"use strict";
function updateSupabaseUI(){ $("supabaseStatus").textContent = currentUser ? "Connected" : "Not logged in"; }

async function checkSupabaseSyncStatus(){
  const sup=getSupabaseClient();
  if(!sup){
    updateSupabaseUI();
    toast('Please log in first');
    return {connected:false, tables:{customers:false,bills:false}, message:'Not logged in'};
  }
  try{
    const [customersResult, billsResult] = await Promise.all([
      sup.from('customers').select('id', { count: 'exact', head: true }),
      sup.from('bills').select('id', { count: 'exact', head: true })
    ]);

    const status = {
      connected: true,
      tables: {
        customers: !customersResult.error,
        bills: !billsResult.error
      },
      customersCount: customersResult.count || 0,
      billsCount: billsResult.count || 0,
      message: ''
    };

    if(customersResult.error || billsResult.error){
      status.connected = false;
      status.message = (customersResult.error ? customersResult.error.message : '') || (billsResult.error ? billsResult.error.message : '');
      console.error('Supabase table check failed:', customersResult.error || billsResult.error);
      toast('Supabase DB check failed: '+status.message);
    } else {
      status.message = `DB ok: ${status.customersCount} customers, ${status.billsCount} bills`;
      toast(status.message);
    }

    return status;
  }catch(err){
    console.error('Supabase sync check error:', err);
    toast('Supabase DB check error: '+(err.message||err));
    return {connected:false, tables:{customers:false,bills:false}, message:(err.message||err)};
  }
}

/* Raw client (used for login). Credentials come from js/config.js. */
function supabaseClient(){
  if(!window.supabase || !SUPABASE_ANON_KEY || SUPABASE_ANON_KEY.startsWith("PASTE_")) return null;
  if(!window._supabaseClient) window._supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return window._supabaseClient;
}
/* Client for data access — only once logged in (the database rejects anonymous requests). */
function getSupabaseClient(){
  return currentUser ? supabaseClient() : null;
}

/* Keep company settings and uploaded images shared across signed-in devices.
   The backups table is already part of the app schema; this uses one dedicated row. */
async function loadSharedSettingsFromSupabase(){
  const sup=getSupabaseClient(); if(!sup)return false;
  try{
    const res=await sup.from('backups').select('id,data').eq('name','billing-settings').order('created_at',{ascending:false}).limit(1);
    if(res.error){console.error('Shared settings load failed:',res.error);return false;}
    if(res.data&&res.data.length){
      settings=Object.assign({},DEFAULT_SETTINGS,(res.data[0].data||{}).settings||{});
      try{save(LS.settings,settings);}catch(err){console.warn('Could not cache shared settings locally:',err);}
      fillSettings();
    }else{
      await saveSharedSettingsToSupabase();
    }
    return true;
  }catch(err){console.error('Shared settings load failed:',err);return false;}
}
async function saveSharedSettingsToSupabase(){
  const sup=getSupabaseClient(); if(!sup)return false;
  try{
    const found=await sup.from('backups').select('id').eq('name','billing-settings').order('created_at',{ascending:false}).limit(1);
    if(found.error){console.error('Shared settings lookup failed:',found.error);return false;}
    const row={name:'billing-settings',data:{settings}};
    const res=found.data&&found.data.length
      ? await sup.from('backups').update(row).eq('id',found.data[0].id)
      : await sup.from('backups').insert([row]);
    if(res.error){console.error('Shared settings save failed:',res.error);return false;}
    return true;
  }catch(err){console.error('Shared settings save failed:',err);return false;}
}

async function uploadBackupToSupabase(){
  const sup=getSupabaseClient(); if(!sup){toast('Please log in first');return;}
  const payload={settings,customers,bills,_v:1};
  try{
    const name='billing-backup-'+todayISO();
    const res=await sup.from('backups').insert([{name,data:payload}]);
    if(res.error){toast('Upload failed: '+(res.error.message||res.error)); console.error(res.error);
      console.log('If table "backups" does not exist, run this SQL in Supabase SQL editor:\nCREATE TABLE public.backups (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, created_at timestamptz DEFAULT now(), name text, data jsonb);');
    }else{toast('Backup uploaded to Supabase');}
  }catch(err){toast('Upload error');console.error(err);}
}

async function listBackupsFromSupabase(){
  const sup=getSupabaseClient(); if(!sup){toast('Please log in first');return;}
  try{
    const res=await sup.from('backups').select('id,name,created_at').order('created_at',{ascending:false}).limit(200);
    if(res.error){toast('List failed: '+res.error.message);console.error(res.error);return;}
    const rows=res.data||[];
    if(!rows.length){toast('No backups found');return;}
    // render modal with list
    const modal=$("backupListModal"); const list=$("backupListBody"); list.innerHTML="";
    rows.forEach(r=>{
      const tr=document.createElement('div'); tr.className='backup-row';
      tr.innerHTML=`<div style="flex:1"><b>${esc(r.name)||'untitled'}</b><div style="color:var(--muted);font-size:12px">${new Date(r.created_at).toLocaleString()}</div></div>
        <div style="display:flex;gap:8px">
          <button class="btn sm" data-id="${r.id}" data-action="load">Load</button>
          <button class="btn ghost sm" data-id="${r.id}" data-action="del">Delete</button>
        </div>`;
      list.appendChild(tr);
    });
    modal.style.display='block';
    // wire buttons
    list.querySelectorAll('button').forEach(btn=>{
      btn.addEventListener('click',async e=>{
        const id=btn.dataset.id, act=btn.dataset.action;
        if(act==='load'){
          if(!confirm('Loading will REPLACE local data. Continue?'))return;
          const rec=await sup.from('backups').select('data').eq('id',id).single();
          if(rec.error){toast('Load failed');console.error(rec.error);return;}
          const d=rec.data.data;
          settings=Object.assign({},DEFAULT_SETTINGS,d.settings||{});
          customers=markUnsynced(d.customers||[]); bills=markUnsynced(d.bills||[]);
          save(LS.settings,settings);save(LS.customers,customers);save(LS.bills,bills);
          fillSettings();cleanStoredImages();refreshCustPicker();newBill();toast('Backup loaded'); modal.style.display='none';
        }else if(act==='del'){
          if(!confirm('Delete this backup?'))return;
          const dres=await sup.from('backups').delete().eq('id',id);
          if(dres.error){toast('Delete failed');console.error(dres.error);return;} 
          toast('Backup deleted');
          // refresh list
          listBackupsFromSupabase();
        }
      });
    });
  }catch(err){toast('List error');console.error(err);}  
}

async function loadLatestBackupFromSupabase(){
  const sup=getSupabaseClient(); if(!sup){toast('Please log in first');return;}
  try{
    const list=await sup.from('backups').select('id,created_at').order('created_at',{ascending:false}).limit(1);
    if(list.error||!list.data||!list.data.length){toast('No backups found');return;}
    const id=list.data[0].id;
    const rec=await sup.from('backups').select('data').eq('id',id).single();
    if(rec.error){toast('Load failed: '+rec.error.message);console.error(rec.error);return;}
    const d=rec.data.data;
    if(!confirm('Loading will REPLACE local data. Continue?')) return;
    settings=Object.assign({},DEFAULT_SETTINGS,d.settings||{});
    customers=markUnsynced(d.customers||[]); bills=markUnsynced(d.bills||[]);
    save(LS.settings,settings);save(LS.customers,customers);save(LS.bills,bills);
    fillSettings();cleanStoredImages();refreshCustPicker();newBill();toast('Backup loaded from Supabase');
  }catch(err){toast('Load error');console.error(err);}  
}

async function loadBillsFromSupabase(reset=false){
  const sup=getSupabaseClient(); if(!sup){toast('Please log in first');return;}
  try{
    if(reset){
      supabaseBillsPage = 0;
      supabaseBillsHasMore = false;
    }
    const start = supabaseBillsPage * SUPABASE_PAGE_SIZE;
    const end = start + SUPABASE_PAGE_SIZE - 1;
    const res = await sup.from('bills').select('id,data').order('created_at',{ascending:false}).range(start,end);
    if(res.error){toast('Load bills failed: '+res.error.message);console.error(res.error);return;}
    const rows = res.data||[];
    if(reset){ const ids=await fetchAllIds(sup,'bills'); if(ids) bills=bills.filter(b=>!isSynced(b)||ids.has(b.id)); }
    const existing = new Map(bills.map(b=>[b.id,b]));
    rows.forEach(r=>{
      const item = Object.assign({}, r.data, {_synced:true});
      // keep a local edit that hasn't been uploaded yet; skip a bill whose delete is still in flight
      if(!isSynced(existing.get(item.id)||{}) || deletingIds.has(item.id)) return;
      existing.set(item.id, item);
    });
    bills = Array.from(existing.values());
    save(LS.bills,bills);
    supabaseBillsHasMore = rows.length === SUPABASE_PAGE_SIZE;
    supabaseBillsPage += 1;
    updateLoadMoreButtons();
    toast('Loaded '+rows.length+' bills from Supabase');
    renderBills();
  }catch(err){toast('Load bills error');console.error(err);}  
}

async function loadCustomersFromSupabase(reset=false){
  const sup=getSupabaseClient(); if(!sup){toast('Please log in first');return;}
  try{
    if(reset){
      supabaseCustomersPage = 0;
      supabaseCustomersHasMore = false;
    }
    const start = supabaseCustomersPage * SUPABASE_PAGE_SIZE;
    const end = start + SUPABASE_PAGE_SIZE - 1;
    const res = await sup.from('customers').select('*').order('created_at',{ascending:false}).range(start,end);
    if(res.error){toast('Load customers failed: '+res.error.message);console.error(res.error);return;}
    const rows = res.data||[];
    if(reset){ const ids=await fetchAllIds(sup,'customers'); if(ids) customers=customers.filter(c=>!isSynced(c)||ids.has(c._id||c.id)); }
    const existing = new Map(customers.map(c=>[(c._id||c.id),c]));
    rows.forEach(r=>{
      // keep a local edit that hasn't been uploaded yet; skip a customer whose delete is still in flight
      if(!isSynced(existing.get(r.id)||{}) || deletingIds.has(r.id)) return;
      const item = {name:r.name,addr:r.addr,gst:r.gst,phone:r.phone||"",_id:r.id,_synced:true};
      existing.set(r.id, item);
    });
    customers = Array.from(existing.values());
    save(LS.customers,customers);
    supabaseCustomersHasMore = rows.length === SUPABASE_PAGE_SIZE;
    supabaseCustomersPage += 1;
    updateLoadMoreButtons();
    toast('Loaded '+rows.length+' customers from Supabase');
    renderCustomers(); refreshCustPicker();
  }catch(err){toast('Load customers error');console.error(err);}  
}

function updateLoadMoreButtons(){
  const billsBtn = $("loadMoreBillsBtn");
  const custBtn = $("loadMoreCustomersBtn");
  if(billsBtn) billsBtn.style.display = supabaseBillsHasMore ? 'inline-flex' : 'none';
  if(custBtn) custBtn.style.display = supabaseCustomersHasMore ? 'inline-flex' : 'none';
}

// Wire UI buttons
$("checkDbSyncBtn").addEventListener('click',checkSupabaseSyncStatus);
$("uploadSupabaseBtn").addEventListener('click',uploadBackupToSupabase);
$("loadMoreBillsBtn").addEventListener('click',()=>loadBillsFromSupabase(false));
$("loadMoreCustomersBtn").addEventListener('click',()=>loadCustomersFromSupabase(false));
// helper: simple uuid v4
function uuidv4(){return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;const v=c==='x'?r:(r&0x3|0x8);return v.toString(16);});}

/* Local deletes alone get undone by the next load from Supabase, so remove the rows there too. */
const deletingIds = new Set(); // loads ignore these until the cloud delete finishes
async function deleteRowsFromSupabase(table,ids,label){
  ids=ids.filter(Boolean);
  const sup=getSupabaseClient(); if(!sup || !ids.length) return;
  ids.forEach(id=>deletingIds.add(id));
  try{
    const res=await sup.from(table).delete().in('id',ids);
    if(res.error){toast(label+' removed here, but cloud delete failed: '+res.error.message);console.error(res.error);}
  }catch(err){toast(label+' removed here, but cloud delete failed');console.error(err);}
  finally{ ids.forEach(id=>deletingIds.delete(id)); }
}
const deleteCustomersFromSupabase = ids => deleteRowsFromSupabase('customers',ids,'Customer');
const deleteBillsFromSupabase = ids => deleteRowsFromSupabase('bills',ids,'Bill');

/* _synced:false marks a record created/edited on this device and not uploaded yet. Only those are
   uploaded, so a stale copy on another device can't re-create a record deleted elsewhere. Records with
   no flag (saved before this existed) count as uploaded — the app always synced on save. */
const isSynced = r => r._synced !== false;
function markUnsynced(list){ return list.map(r=>Object.assign({}, r, {_synced:false})); }
/* Every id in the table (paged, as Supabase returns at most 1000 rows per request); null on error. */
async function fetchAllIds(sup,table){
  const ids=new Set();
  for(let from=0;;from+=1000){
    const res=await sup.from(table).select('id').range(from,from+999);
    if(res.error){console.error(res.error);return null;}
    res.data.forEach(r=>ids.add(r.id));
    if(res.data.length<1000) return ids;
  }
}

function ensureCustomerIds(){
  let changed=false;
  customers=customers.map(c=>{ if(!c._id){ c._id=uuidv4(); c._synced=false; changed=true;} return c; });
  if(changed) save(LS.customers,customers);
}

async function syncCustomersAndBillsToSupabase(options={}){
  const quietSuccess = !!options.quietSuccess;
  const sup=getSupabaseClient(); if(!sup){if(!quietSuccess) toast('Please log in first');return false;}
  try{
    ensureCustomerIds();
    const dirtyCust = customers.filter(c=>!isSynced(c)), dirtyBills = bills.filter(b=>!isSynced(b));
    const custRows = dirtyCust.map(c=>({id:c._id,name:c.name,addr:c.addr,gst:c.gst,phone:c.phone||null}));
    const billRows = dirtyBills.map(b=>{ const {_synced,...data}=b; return {id:b.id,data}; });
    const errors = [];
    if(custRows.length){
      let r1 = await sup.from('customers').upsert(custRows,{onConflict:'id'});
      // Older databases have no "phone" column yet — sync the rest and explain how to add it
      if(r1.error && /phone/i.test(r1.error.message)){
        console.warn('customers.phone column missing. Run in Supabase SQL editor: ALTER TABLE public.customers ADD COLUMN phone text;');
        if(!quietSuccess) toast('Phone numbers not synced: run "ALTER TABLE public.customers ADD COLUMN phone text;" in Supabase SQL editor');
        r1 = await sup.from('customers').upsert(custRows.map(({phone,...rest})=>rest),{onConflict:'id'});
      }
      if(r1.error){errors.push('Customers: '+r1.error.message);console.error(r1.error);}
      else { dirtyCust.forEach(c=>{c._synced=true;}); save(LS.customers,customers); }
    }
    if(billRows.length){
      const r2 = await sup.from('bills').upsert(billRows,{onConflict:'id'});
      if(r2.error){errors.push('Bills: '+r2.error.message);console.error(r2.error);}
      else { dirtyBills.forEach(b=>{b._synced=true;}); save(LS.bills,bills); }
    }
    if(errors.length){
      const msg = errors.join(' | ');
      if(!quietSuccess){
        const detail = /permission denied|row level security|RLS|policy/i.test(msg) ? ' Permission denied by Supabase RLS. Run the SQL below in Supabase SQL editor, then retry: ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY; ALTER TABLE public.bills ENABLE ROW LEVEL SECURITY; CREATE POLICY "Allow anon full access to customers" ON public.customers FOR ALL USING (true) WITH CHECK (true); CREATE POLICY "Allow anon full access to bills" ON public.bills FOR ALL USING (true) WITH CHECK (true);' : ' Check that the tables exist and the anon key has write access.';
        toast('Supabase sync failed: '+msg + detail);
      }
      console.error('Supabase sync failed:', errors);
      return false;
    }
    if(!quietSuccess) toast('Customers and bills synced to Supabase');
    return true;
  }catch(err){
    const msg = err.message || err;
    if(!quietSuccess) toast('Supabase sync error: '+msg + ' Check tables and RLS policy.');
    console.error(err);
    return false;
  }  
}

$("syncDataBtn").addEventListener('click',syncCustomersAndBillsToSupabase);
$("listSupabaseBtn").addEventListener('click',listBackupsFromSupabase);
$("loadSupabaseLatestBtn").addEventListener('click',loadLatestBackupFromSupabase);

function initAccordion(container){
  const items = container.querySelectorAll('.accordion-item');
  items.forEach((item, idx)=>{
    const btn = item.querySelector('.accordion-toggle');
    const panel = item.querySelector('.accordion-panel');
    // first item open by default
    if(idx===0){
      btn.classList.add('active');
      panel.classList.add('active');
    }
    btn.addEventListener('click',()=>{
      // close all others
      items.forEach(otherItem=>{
        const otherBtn = otherItem.querySelector('.accordion-toggle');
        const otherPanel = otherItem.querySelector('.accordion-panel');
        otherBtn.classList.remove('active');
        otherPanel.classList.remove('active');
      });
      // open this one
      btn.classList.add('active');
      panel.classList.add('active');
    });
  });
}

updateSupabaseUI();
initAccordion($("view-settings"));
// modal close
try{ $("closeBackupList").addEventListener('click',()=>$("backupListModal").style.display='none'); }catch(e){}

/* Database tables and login-only access rules: see supabase-setup.sql */
