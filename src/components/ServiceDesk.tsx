import React, { useEffect, useState } from "react";
import {sessionFetch} from "../lib/sessionFetch.js";
import type {UserProfile} from "../types.js";

type Row = Record<string,string>;
type Result = {account?:Row;sessions?:number;activity?:{at:string;kind:string}[];errors?:{at:string;route:string;status:number}[];plan?:string;limits?:Record<string,number>;used?:Record<string,number>;rows?:Row[];more?:boolean;case?:Row;replies?:Row[];metrics?:Record<string,number|null>;features?:{route:string;requests:number;users:number}[];database?:string};
type Section = "overview"|"cases"|"users"|"audit"|"announcements";
async function api(path:string,method="GET",body?:unknown):Promise<Result>{
  const response=await sessionFetch("/api/service/"+path,{method,headers:{"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
  const data=await response.json();
  if(!response.ok)throw Error(data.error || "Request failed.");
  return data;
}
export function ServiceDesk({user}:{user:UserProfile}){
  const admin=user.role==="administrator",staff=user.role!=="student";
  const [section,select]=useState<Section>(admin?"overview":"cases");
  const [page,setPage]=useState(1),[term,search]=useState(""),[status,filter]=useState(""),[role,filterRole]=useState("");
  const [key,open]=useState(""),[revision,reload]=useState(0),[result,setResult]=useState<Result|null>(null);
  const [error,fail]=useState(""),[busy,working]=useState(false);
  const query=new URLSearchParams({page:String(page),...(section==="users"?{q:term,status,role}:{})});
  const path=(section==="cases"||section==="users")&&key?section+"/"+key:section+"?"+query;
  useEffect(()=>{let alive=true;setResult(null);fail("");api(path).then(data=>{if(alive)setResult(data);}).catch(e=>{if(alive)fail(e.message);});return()=>{alive=false;};},[path,revision]);
  async function save(path:string,method:string,body:unknown,form?:HTMLFormElement){
    working(true);fail("");
    try{await api(path,method,body);form?.reset();reload(n=>n+1);}catch(e){fail(e instanceof Error?e.message:"Request failed.");}finally{working(false);}
  }
  const [entitlements,setEntitlements]=useState<Result>();
  useEffect(()=>{let active=true;api("entitlements").then(data=>{if(active)setEntitlements(data);}).catch(()=>{});return()=>{active=false;};},[revision]);
  function submit(e:React.FormEvent<HTMLFormElement>,endpoint:string,method="POST"){
    e.preventDefault();const f=e.currentTarget;const values=Object.fromEntries(new FormData(f));
    void save(endpoint,method,values,f);
  }
  const sections:Section[]=admin?["overview","users","cases","announcements","audit"]:["cases","announcements"];
  const names={overview:"Overview",users:"Accounts",cases:staff?"Service queue":"My support requests",announcements:"Announcements",audit:"Audit log"};
  const messageForm=(ticket:boolean)=><form className="grid gap-2" onSubmit={e=>submit(e,section)}>
    {ticket&&<select aria-label="Request type" name="kind" className="ui-field"><option value="ticket">Support ticket</option><option value="feedback">Feedback</option></select>}
    <input className="ui-field" name="title" required maxLength={160} placeholder="Subject" aria-label="Subject"/>
    <textarea className="ui-field" name="body" required maxLength={4000} placeholder="Message" aria-label="Message"/>
    <button disabled={busy} className="ui-button">{ticket?"Send request":"Publish announcement"}</button></form>;
  return <section className="mx-auto w-full max-w-5xl space-y-5 p-4 md:p-8">
    <h1 className="text-2xl font-semibold">{admin?"Administration":staff?"Support desk":"Support and updates"}</h1>
    <nav className="flex flex-wrap gap-2">{sections.map(s=><button className="ui-button" aria-pressed={s===section} key={s} onClick={()=>{select(s);open("");setPage(1);}}>{names[s]}</button>)}</nav>
    {entitlements?.limits&&<p className="text-sm text-muted">{entitlements.plan} plan · Today (UTC) · {Object.entries(entitlements.limits).map(([k,v])=>k+" "+(entitlements.used?.[k]||0)+"/"+v).join(" · ")}</p>}
    {error&&<p role="alert">{error} <button onClick={()=>reload(n=>n+1)}>Retry</button></p>}
    {section==="users"&&<div className="flex flex-wrap gap-2"><input aria-label="Search accounts" placeholder="Search name or email" className="ui-field" value={term} onChange={e=>{search(e.target.value);setPage(1);}}/>
    <select aria-label="Account status" value={status} onChange={e=>{filter(e.target.value);setPage(1);}}><option value="">All statuses</option>{["active","suspended"].map(v=><option key={v}>{v}</option>)}</select>
    <select aria-label="Account role" value={role} onChange={e=>{filterRole(e.target.value);setPage(1);}}><option value="">All roles</option>{["student","support","administrator"].map(v=><option key={v}>{v}</option>)}</select></div>}
    {!result&&!error&&<p role="status">Loading {names[section].toLowerCase()}…</p>}
    {result?.metrics&&<><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(result.metrics).map(([k,v])=><div className="rounded-lg border border-default p-4" key={k}><p>{k}</p><strong className="text-xl">{v===null?"Unavailable":v.toLocaleString(undefined,{maximumFractionDigits:6})}</strong></div>)}</div>
    <p>Database health · {result.database}</p><a className="ui-button" href="/api/service/overview.csv" download>Export metrics CSV</a>
    <h2>Feature adoption · last 30 days</h2>{!result.features?.length&&<p>No feature activity recorded.</p>}{result.features?.map(f=><p key={f.route}>{f.route} · {f.requests} requests · {f.users} users</p>)}</>}
    {result?.errors&&<details><summary>Recent request errors</summary>{result.errors.length?result.errors.map((r,i)=><p key={i}>{r.at} UTC · {r.status} · {r.route}</p>):<p>No recent errors.</p>}</details>}
    {result?.account&&<><button className="ui-button" onClick={()=>open("")}>Back to accounts</button><h2>{result.account.name}</h2><p>{result.account.email} · {result.account.role} · {result.account.status} · {result.sessions} active sessions</p><h3>Recent activity</h3>{result.activity?.map((r,i)=><p key={i}>{r.at} UTC · {r.kind}</p>)}</>}
    {result?.rows&&!result.rows.length&&<p>No records found.</p>}
    {result?.rows?.map(r=><article className="rounded-lg border border-default p-4 space-y-2" key={r.id}>
      {section==="cases"?<button className="ui-button" onClick={()=>open(r.id)}>{r.subject} · {r.kind} · {r.priority} · {r.status}</button>:section==="users"?<>
      <button className="ui-button" onClick={()=>open(r.id)}>{r.name}</button><p>{r.email} · {r.role} · {r.status} · {r.plan}</p><p>Registered {new Date(r.created_at+"Z").toLocaleDateString()}</p>
      {r.role!=="administrator"&&<form className="flex flex-wrap gap-2" onSubmit={e=>submit(e,"users/"+r.id,"PATCH")}><select aria-label="Change status" name="status" defaultValue={r.status}><option>active</option><option>suspended</option></select>
      <select aria-label="Plan" name="plan" defaultValue={r.plan}><option>standard</option><option>plus</option></select><button disabled={busy} className="ui-button">Save account</button></form>}</>:section==="announcements"?<><h2>{r.title}</h2><p className="whitespace-pre-wrap">{r.body}</p></>:<><strong>{r.action}</strong><p>{r.created_at} UTC · Actor {r.actor||(r.action.startsWith("host.")?"Host operator":"Deleted account")} · {r.target}</p></>}
    </article>)}
    {result?.rows&&<div className="flex gap-2">{page>1&&<button className="ui-button" onClick={()=>setPage(page-1)}>Previous page</button>}{result.more&&<button className="ui-button" onClick={()=>setPage(page+1)}>Next page</button>}</div>}
    {section==="announcements"&&admin&&messageForm(false)}
    {section==="cases"&&!key&&messageForm(true)}
    {key&&result?.case&&<><button className="ui-button" onClick={()=>open("")}>Back to requests</button><h2>{result.case.subject}</h2><p>{result.case.body}</p>
    <p>{result.case.priority} priority · {result.case.status} · {result.case.assignee===user.id?"Assigned to you":result.case.assignee?"Assigned":"Unassigned"}</p>
    {staff&&<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void save("cases/"+key,"PATCH",{priority:f.get("priority"),status:f.get("status"),assign_to_me:f.has("assign")});}}>
    <select aria-label="Priority" name="priority" defaultValue={result.case.priority}>{["low","normal","high"].map(x=><option key={x}>{x}</option>)}</select>
    <select aria-label="Resolution" name="status" defaultValue={result.case.status}>{["open","in_progress","resolved"].map(x=><option key={x}>{x}</option>)}</select>
    <label><input type="checkbox" name="assign"/> Assign to me</label><button disabled={busy} className="ui-button">Update request</button></form>}
    {result.replies?.map((r,i)=><blockquote className="border-l-2 pl-3" key={i}><strong>{r.author||"Deleted account"}</strong><p>{r.body}</p></blockquote>)}
    <form className="grid gap-2" onSubmit={e=>submit(e,"cases/"+key+"/replies")}><textarea name="body" aria-label="Reply" required maxLength={4000} className="ui-field"/><button className="ui-button" disabled={busy}>Send reply</button></form></>}
  </section>;
}
