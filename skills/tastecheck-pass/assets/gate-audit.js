/* tastecheck-pass — cold-load heuristic audit. Paste into the browser devtools Console on a FRESH,
   untouched load of the finished page (no clicks, no scrolling, no toggles first).
   It checks the claims that self-reported gate tables most often get wrong: cold-load
   state honesty (errors showing before input, hidden defeated by CSS, unrevealed
   content) and the countable structural/surface tells (uniform card grids, stat
   bands, pill CTAs, default display faces, the indigo gradient), plus the 2026 craft
   layer: production-copy/dev-artifact leaks, broken images, numeric columns without
   tabular figures, sparse over-simplified card grids and non-concentric nested radii.
   Light DOM, open shadow roots and same-origin iframes are all walked. Companion to the
   a11y-pass audit.js — run both.
   Usage: copy this whole file → devtools Console → Enter. Or: gateAudit() to re-run.
   Paste the printed lines into the TASTECHECK PASS report Notes — script output is
   the evidence; a checkmark without it is a claim. This asset is not the release
   authority: bind its output into release-gate.mjs instead. */
(function gateAudit(){
  const fails=[], warns=[], notes=[];
  const cs=el=>getComputedStyle(el);
  const visible=el=>{
    const s=cs(el);
    if(s.display==='none'||s.visibility==='hidden')return false;
    const r=el.getBoundingClientRect();
    return r.width>0&&r.height>0;
  };
  const text=el=>(el.textContent||'').replace(/\s+/g,' ').trim();
  const name=el=>{
    let n=el.tagName.toLowerCase()
      +(el.id?'#'+el.id:'')
      +(el.classList.length?'.'+el.classList[0]:'');
    if(!el.id&&!el.classList.length&&el.parentElement){
      /* anonymous element — add position + parent so the locator stays usable */
      const sibs=[...el.parentElement.children].filter(s=>s.tagName===el.tagName);
      if(sibs.length>1)n+=`:nth-of-type(${sibs.indexOf(el)+1})`;
      const p=el.parentElement;
      n=p.tagName.toLowerCase()+(p.id?'#'+p.id:'')
        +(p.classList.length?'.'+p.classList[0]:'')+' > '+n;
    }
    return n;
  };
  const px=v=>parseFloat(v)||0;
  const bodyFont=px(cs(document.body).fontSize)||16;
  const craft=[];
  /* Every element: light DOM, open shadow roots, same-origin iframes (defensive: any API a
     host lacks just narrows the walk; it never throws). */
  const deepAll=()=>{
    const out=[];
    const visit=r=>{
      let list=[];
      try{list=[...r.querySelectorAll('*')];}catch(e){return;}
      for(const el of list){
        out.push(el);
        try{if(el.shadowRoot)visit(el.shadowRoot);}catch(e){}
        try{if(el.tagName==='IFRAME'&&el.contentDocument&&el.contentDocument.body)visit(el.contentDocument);}catch(e){}
      }
    };
    visit(document.body||document);
    return out;
  };
  const ALL=deepAll();
  const roots=[document];
  ALL.forEach(el=>{try{if(el.shadowRoot)roots.push(el.shadowRoot);}catch(e){}});
  const deepQuery=sel=>{const out=[];for(const r of roots){try{out.push(...r.querySelectorAll(sel));}catch(e){}}return out;};
  /* One canvas parses any CSS color the browser understands (oklch, hsl, color(display-p3)…)
     into sRGB bytes; hosts without canvas fall back to rgb() parsing. */
  let cx=null;
  try{const c=document.createElement('canvas');c.width=c.height=1;cx=c.getContext&&c.getContext('2d',{willReadFrequently:true});}catch(e){cx=null;}
  const toRgb=c=>{
    if(cx){try{cx.clearRect(0,0,1,1);cx.fillStyle='#000';cx.fillStyle=c;cx.fillRect(0,0,1,1);const d=cx.getImageData(0,0,1,1).data;return [d[0],d[1],d[2]];}catch(e){}}
    const m=String(c).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);return m?m.slice(1,4).map(Number):null;
  };

  /* Exhibits: a page that SHOWS a tell on purpose (a "what we reject" swatch, a
     before/after demo) marks that region with data-tastecheck-exhibit. Tell checks
     (6, 7, 9, 10) skip it; cold-load checks never do. Honored only while all
     marked regions together cover <= 25% of the page, so a whole slop page cannot
     opt out. Every skip is listed in notes so a reviewer can see it. */
  const root=document.documentElement||document.body||{};
  const pageArea=Math.max(1,(root.scrollWidth||0)*(root.scrollHeight||0));
  let exhibitEls=[];
  try{exhibitEls=[...document.querySelectorAll('[data-tastecheck-exhibit]')];}catch(e){exhibitEls=[];}
  const exhibitArea=exhibitEls.reduce((a,el)=>{const r=el.getBoundingClientRect();return a+r.width*r.height;},0);
  const exhibitShare=exhibitArea/pageArea;
  const honorExhibits=exhibitEls.length>0&&exhibitShare<=0.25;
  if(exhibitEls.length&&!honorExhibits)
    warns.push(`exhibit markers cover ${Math.round(exhibitShare*100)}% of the page (> 25%) — not honored; tells inside them count`);
  else if(honorExhibits)
    notes.push(`${exhibitEls.length} exhibit region(s) skipped by tell checks (${Math.round(exhibitShare*100)}% of page): ${exhibitEls.slice(0,4).map(name).join(', ')}`);
  const inExhibit=el=>honorExhibits&&typeof el.closest==='function'&&!!el.closest('[data-tastecheck-exhibit]');

  /* 1. FAIL — [hidden] defeated by author CSS (a display rule beats the attribute) */
  const hiddenHits=[];
  document.querySelectorAll('[hidden]').forEach(el=>{
    if(cs(el).display!=='none'){
      hiddenHits.push(el);
      const t=text(el);
      fails.push(`[hidden] rendered visible (CSS display:${cs(el).display} beats the attribute): ${name(el)}${t?` — "${t.slice(0,40)}"`:''}`);
    }
  });

  /* 2. FAIL — error/alert content visible before any user input. One defect, one
        line: anything check 1 already reported (or its wrapper) is skipped here */
  const errCands=[...document.querySelectorAll('[role="alert"],[aria-invalid="true"],[class*="error" i]')];
  errCands.forEach(el=>{
    if(errCands.some(o=>o!==el&&o.contains(el)))return; /* outermost only */
    if(hiddenHits.some(h=>h===el||h.contains(el)||el.contains(h)))return;
    if(el.matches('[aria-invalid="true"]')&&el.matches('input,select,textarea')){
      fails.push(`field marked aria-invalid on a fresh load: ${name(el)}`);
      return;
    }
    const t=text(el);
    if(t&&visible(el))
      fails.push(`error text visible before any input: "${t.slice(0,60)}" (${name(el)})`);
  });

  /* 3. FAIL — stuck busy state on a fresh load */
  document.querySelectorAll('[aria-busy="true"]').forEach(el=>{
    if(visible(el))fails.push(`aria-busy="true" on a fresh load: ${name(el)}`);
  });

  /* 4. WARN — unrevealed content: real text sitting at computed opacity 0
        (the scroll-reveal trap: stylesheet hides it, JS never showed it) */
  const ghost=ALL.filter(el=>
    cs(el).opacity==='0'&&cs(el).display!=='none'
    &&!el.closest('[hidden],[aria-hidden="true"]')&&text(el).length>60);
  const ghostTop=ghost.filter(el=>!ghost.some(o=>o!==el&&o.contains(el)));
  ghostTop.slice(0,5).forEach(el=>
    warns.push(`content at opacity 0 on load (unrevealed?): ${name(el)} — "${text(el).slice(0,50)}…"`));
  if(ghostTop.length>5)warns.push(`…and ${ghostTop.length-5} more opacity-0 blocks`);

  /* 5. WARN — skeleton placeholders visible on a fresh load */
  const skel=[...document.querySelectorAll('[class*="skeleton" i]')].filter(visible);
  if(skel.length)warns.push(`${skel.length} skeleton placeholder(s) visible on load (stuck loading state?)`);

  /* 6. WARN — the uniform card grid (N identical bordered/rounded siblings) */
  const seen=new Set();
  const cardGroups=[];
  ALL.forEach(parent=>{
    if(inExhibit(parent))return;
    const kids=[...parent.children].filter(visible);
    if(kids.length<3)return;
    const sig=el=>el.tagName+'|'+[...el.classList].sort().join('.');
    const groups={};
    kids.forEach(k=>{(groups[sig(k)]=groups[sig(k)]||[]).push(k);});
    Object.values(groups).forEach(g=>{
      if(g.length<3)return;
      const r0=g[0].getBoundingClientRect();
      if(r0.width*r0.height<12000)return;
      const same=g.every(k=>{
        const r=k.getBoundingClientRect();
        return Math.abs(r.width-r0.width)<9&&Math.abs(r.height-r0.height)<9;
      });
      const s0=cs(g[0]);
      const cardish=px(s0.borderRadius)>=4||s0.boxShadow!=='none'
        ||(px(s0.borderTopWidth)>0&&px(s0.borderBottomWidth)>0
           &&px(s0.borderLeftWidth)>0&&px(s0.borderRightWidth)>0);
      const key=name(parent)+sig(g[0]);
      if(same&&cardish&&!seen.has(key)){
        seen.add(key);
        cardGroups.push(g);
        warns.push(`uniform card grid: ${g.length}× identical ${name(g[0])} in ${name(parent)} (equal size, bordered/rounded — the "three cards" tell?)`);
      }
    });
  });

  /* 7. WARN — the stat-counter band (3+ big numeric callouts in one container).
        Not stats: ordered lists, 01/02/03 ordinals (enumerations), and bare prices
        ($29 = pricing tier; currency only counts with a magnitude suffix, $2M) */
  ALL.forEach(parent=>{
    if(parent.tagName==='OL'||inExhibit(parent))return;
    const kids=[...parent.children].filter(visible);
    if(kids.length<3)return;
    const stat=kids.filter(k=>{
      /* the biggest-font short text inside the block is the candidate numeral */
      const lead=[k,...k.querySelectorAll('*')]
        .filter(e=>{const t=text(e);return t&&t.length<=8;})
        .sort((a,b)=>px(cs(b).fontSize)-px(cs(a).fontSize))[0];
      if(!lead||px(cs(lead).fontSize)<bodyFont*1.6)return false;
      /* a numeral in a date context (event lists, calendars) is not a stat */
      if(lead.closest('time,[class*="date" i],[class*="day" i],[class*="month" i]'))return false;
      const t=text(lead).trim();
      if(/^[$€£]/.test(t))return /^[$€£]\d[\d.,]*\s?(k|K|M)\+?$/.test(t);
      return /^~?(?!0\d)\d[\d.,]*\s?(%|\+|k|K|M|x|×)?\+?$/.test(t);
    });
    if(stat.length>=3&&!seen.has('stat'+name(parent))){
      seen.add('stat'+name(parent));
      warns.push(`stat-counter band: ${stat.length} numeric callouts in ${name(parent)} (the SaaS social-proof tell?)`);
    }
  });

  /* 8. NOTE/WARN — computed display face (catches what source greps miss) */
  const h=document.querySelector('h1')||document.querySelector('h2');
  if(h){
    /* The declared first family is only the display face if it actually loaded: a 404'd
       webfont renders in the next family, so walk the stack with document.fonts.check(). */
    const fams=cs(h).fontFamily.split(',').map(f=>f.replace(/["']/g,'').trim()).filter(Boolean);
    let face=fams[0]||'';
    try{
      if(document.fonts&&typeof document.fonts.check==='function'){
        const w=cs(h).fontWeight||'400';
        const loaded=fams.find(f=>/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system|emoji|math)$/i.test(f)||document.fonts.check(`${w} 16px "${f}"`));
        if(loaded&&loaded!==fams[0]){
          warns.push(`display face "${fams[0]}" is declared but did not load — the heading renders in "${loaded}"`);
          face=loaded;
        }
      }
    }catch(e){}
    if(/^(inter|roboto|arial|helvetica( neue)?|open sans|system-ui|-apple-system|segoe ui|ui-sans-serif)$/i.test(face))
      warns.push(`display face resolves to "${face}" — the safe-font tell (computed, after font fallback)`);
    else notes.push(`display face resolves to "${face}"`);
  }

  /* 9. WARN — pill text CTA (computed radius ≥ half the height on a text button) */
  deepQuery('a,button,[role="button"],input[type="submit"]').forEach(el=>{
    if(!visible(el)||inExhibit(el))return;
    const t=text(el)||el.value||'';
    const r=el.getBoundingClientRect();
    if(t.length>=8&&r.height>=30&&px(cs(el).borderRadius)>=r.height/2)
      warns.push(`pill text CTA: "${t.slice(0,30)}" (${name(el)}, radius ${cs(el).borderRadius} on ${Math.round(r.height)}px)`);
  });

  /* 10. WARN — the blue/indigo→violet gradient (computed, any element). Judged by
        hue, not exact hex: one saturated stop in blue–indigo (215–250°) and one in
        violet–purple (255–300°) inside the same gradient. */
  const rgbStops=bg=>[...bg.matchAll(/(?:rgba?|hsla?|hwb|oklch|oklab|lch|lab|color)\([^()]*\)|#[0-9a-f]{3,8}\b/gi)].map(m=>toRgb(m[0])).filter(Boolean);
  const hueSat=([r,g,b])=>{
    r/=255;g/=255;b/=255;
    const mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn,l=(mx+mn)/2;
    if(!d)return [0,0];
    const sat=d/(1-Math.abs(2*l-1));
    let h=mx===r?((g-b)/d)%6:mx===g?(b-r)/d+2:(r-g)/d+4;
    h*=60;if(h<0)h+=360;
    return [h,sat];
  };
  for(const el of [document.body,...ALL].filter(Boolean)){
    if(inExhibit(el))continue;
    const bg=cs(el).backgroundImage;
    if(!bg.includes('gradient'))continue;
    const hs=rgbStops(bg).map(hueSat).filter(([,sat])=>sat>=0.45);
    const blue=hs.some(([h])=>h>=215&&h<250), violet=hs.some(([h])=>h>=255&&h<=300);
    if(blue&&violet){
      warns.push(`indigo→violet gradient on ${name(el)} — the canonical AI tell`);
      break;
    }
  }

  /* 11. FAIL — production-copy & dev-artifact leaks in visible text (code/pre examples are
        allowlisted): container paths, INTERNAL labels, TODO/FIXME notes, unresolved
        "(Default pending decision.)", [object Object], NaN, bare undefined. Raw text-node
        values are read, so text-transform: uppercase never manufactures an INTERNAL. */
  const LEAKS=[
    ['container path',/(?<![\w.:/~-])\/(?:app|workspaces?|srv|opt|root)\/[\w.@-]+/],
    ['INTERNAL label',/(?<![\w-])INTERNAL(?![\w-])/],
    ['TODO/FIXME note',/\b(?:TODO|FIXME|XXX|HACK)\s*:/],
    ['unresolved placeholder',/\(Default pending decision\.?\)/i],
    ['[object Object] rendered',/\[object (?:Object|Promise|Array)\]/],
    ['NaN rendered',/(?<![\w-])NaN(?![\w-])/],
    ['undefined rendered',/^\s*undefined\s*$|(?<=[:=$€£#(]\s?)undefined\b/i],
  ];
  const leakHits=new Map();
  ALL.forEach(el=>{
    if(inExhibit(el))return;
    try{if(el.closest('code,pre,kbd,samp,var,script,style,noscript,template,textarea,[data-tastecheck-allow-dev-copy]'))return;}catch(e){}
    const own=[...(el.childNodes||[])].filter(n=>n.nodeType===3).map(n=>n.nodeValue||'').join(' ');
    if(!own.trim()||!visible(el))return;
    for(const [label,re] of LEAKS){
      const m=own.match(re);
      if(m&&!leakHits.has(label))leakHits.set(label,`"${m[0].slice(0,40)}" in ${name(el)}`);
    }
  });
  leakHits.forEach((where,label)=>fails.push(`dev copy leak — ${label}: ${where}`));

  /* 12. FAIL — broken images on a fresh load (decoded to nothing) */
  deepQuery('img').forEach(img=>{
    try{
      const src=img.currentSrc||img.src||'';
      if(img.complete&&img.naturalWidth===0&&src&&!/^data:/.test(src)&&visible(img))
        fails.push(`broken image: ${name(img)} — ${src.split('/').slice(-2).join('/').slice(0,60)}`);
    }catch(e){}
  });

  /* 13. CRAFT — numeric columns and readouts without tabular figures jitter as values
        update; telemetry wants tabular-nums (+ lining-nums). Monospace faces are exempt. */
  const numeric=t=>/^[−+-]?[$€£]?\s?\d[\d.,\s\u202f]*\s?(%|[a-zA-Z°µ]{1,3})?$/.test(t);
  const proportional=el=>{const s=cs(el);return !/tabular-nums/.test(s.fontVariantNumeric||'')&&!/mono|courier|consolas|menlo/i.test(s.fontFamily||'');};
  const tabular=[];
  deepQuery('table').forEach(t=>{
    if(inExhibit(t)||!visible(t))return;
    const cells=[...t.querySelectorAll('td')].filter(c=>numeric(text(c)));
    if(cells.length>=3&&cells.filter(proportional).length>=3)tabular.push(`${name(t)} (${cells.length} numeric cells)`);
  });
  deepQuery('[class*="kpi" i],[class*="metric" i],[class*="readout" i],[class*="gauge" i],[class*="telemetry" i],[role="meter"],[role="timer"],output').forEach(el=>{
    if(inExhibit(el)||!visible(el))return;
    const t=text(el);
    if(t&&t.length<=16&&numeric(t)&&proportional(el)&&tabular.length<6)tabular.push(`${name(el)} "${t}"`);
  });
  if(tabular.length)craft.push(`numbers without tabular-nums: ${tabular.slice(0,3).join(', ')}${tabular.length>3?` (+${tabular.length-3})`:''} — figures shift width as values change`);

  /* 14. CRAFT — over-simplification: a uniform card grid whose cards are mostly padding
        (≥32px padding, <80 characters each) is the 2026 sparse-flat-card tell; nested
        rounded boxes whose inner radius is not ≤ outer radius − padding look off-centre. */
  cardGroups.forEach(g=>{
    const avgText=g.reduce((a,k)=>a+text(k).length,0)/g.length;
    const s0=cs(g[0]);
    const pad=Math.min(px(s0.paddingTop),px(s0.paddingLeft));
    if(pad>=32&&avgText<80)craft.push(`sparse over-simplified cards: ${g.length}× ${name(g[0])} with ${Math.round(pad)}px padding around ~${Math.round(avgText)} characters — keep the domain's density`);
  });
  let radiusHits=0;
  for(const el of ALL){
    if(radiusHits>=3)break;
    const p=el.parentElement;
    if(!p||inExhibit(el))continue;
    const ro=px(cs(p).borderTopLeftRadius||cs(p).borderRadius), ri=px(cs(el).borderTopLeftRadius||cs(el).borderRadius);
    if(ro<8||ri<4)continue;
    const pr=p.getBoundingClientRect(), er=el.getBoundingClientRect();
    const padX=er.left-pr.left, padY=er.top-pr.top;
    if(padX<2||padY<2||padX>48||padY>48||Math.abs(padX-padY)>2)continue; // inner box sits in the corner
    if(ri>ro-Math.min(padX,padY)+2){radiusHits++;craft.push(`non-concentric radius: ${name(el)} radius ${Math.round(ri)}px inside ${name(p)} radius ${Math.round(ro)}px at ${Math.round(padX)}px inset (inner should be ≤ ${Math.max(0,Math.round(ro-padX))}px)`);}
  }

  /* report */
  const verdict=fails.length?'FAIL':(warns.length||craft.length)?'REVIEW WARNS':'CLEAN';
  const wShow=warns.length>12?[...warns.slice(0,12),`…and ${warns.length-12} more warns`]:warns;
  const lines=[
    'TASTECHECK GATE AUDIT — fresh-load + tells (paste into the gate report)',
    ...fails.map(f=>'✗ FAIL '+f),
    ...wShow.map(w=>'⚠ WARN '+w),
    ...craft.map(c=>'⚠ CRAFT '+c),
    ...notes.map(n=>'— '+n),
    `verdict: ${verdict} — ${fails.length} fail / ${warns.length} warn / ${craft.length} craft · 14 checks · gateAudit() to re-run`,
    `Scope: light DOM + ${roots.length-1} open shadow root(s) + same-origin iframes; closed shadow roots and cross-origin iframes are not audited.`,
    'Reminder: run on a FRESH load. Warns are evidence for judgment against the committed spec, not verdicts.'
  ];
  console.log(lines.join('\n'));
  window.gateAudit=gateAudit;
  /* Automation surface: a browser-driving harness (Playwright/Puppeteer/CDP) that
     injects this file reads the structured result here instead of scraping the
     console — addScriptTag runs the IIFE synchronously, so __gateAudit is set by
     the time the inject call resolves. warns is the FULL list, not the console cap. */
  window.__gateAudit={verdict,fails,warns,craft,notes};
  return window.__gateAudit;
})();
