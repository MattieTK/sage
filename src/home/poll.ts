// Sandboxed sample artifact. The disposable demo host accepts only these choices.
export const candidates = ['Maya', 'Sam', 'Jo'];
export const voteTitle = 'Discussion host poll';
export const hostPoll = `
<style>
*{box-sizing:border-box}
body{margin:0;font:clamp(15px,2.2vw,32px)/1.3 var(--font-sans,system-ui);color:var(--fg);background:var(--bg)}
main{max-width:48em;margin:auto}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:.6em;flex-wrap:wrap}
header{font-weight:600}small{color:var(--fg-2);font-size:.78em}
section{display:grid;grid-template-columns:repeat(3,1fr);gap:.65em;margin:.8em 0}
button{font:inherit;color:inherit;cursor:pointer}
section button{position:relative;display:grid;gap:.35em;text-align:left;border:2px solid var(--border,#ddd);background:var(--bg-2,#f4f6ef);padding:.8em;border-radius:.7em}
button:hover,button[aria-pressed=true]{border-color:#58996a}
button:focus-visible{outline:3px solid #619ed1;outline-offset:2px}
b{font-size:1.18em}span{font-size:.82em;align-self:start;min-height:2.6em}
strong{display:block;font-weight:600;font-size:.84em}
i{display:block;background:#649b72;height:.32em;border-radius:1em}
em{display:block;color:#fff;background:#296047;padding:.45em .6em;text-align:center;border-radius:.4em;font-size:.85em;font-style:normal}
[aria-pressed=true] em{background:#d6ebd6;color:#18452c}
footer{font-size:.88em}footer button{border:0;background:transparent;text-decoration:underline}
@media(max-width:490px),(max-aspect-ratio: 1/1){section{grid-template-columns:1fr}section button{grid-template-columns:1fr auto;align-items:center;padding:.6em}span{min-height:0;grid-column:1}strong{grid-row:1;grid-column:2}em{grid-column:2;grid-row:2}i{grid-column:1/-1}}
@media(max-aspect-ratio: 1/1) and (min-width:491px){body{font-size:4.1vw}section button{padding:.75em}footer button{padding:.8em 1.3em;background:var(--bg-2);border-radius:.5em}}
</style>
<main>
<header>Who should host the discussion? <small>Sample vote · 3 votes cast</small></header>
<section></section>
<footer><output aria-live="polite">It’s a tie. Cast the deciding vote.</output><button hidden>Undo vote</button></footer>
</main>
<script>
const names = ${JSON.stringify(candidates)};
const roles = ['Led our last workshop', 'Suggested the topic', 'Hosts the book club'];
const send = choice => parent.postMessage({type:'sample:vote',choice},'*');
const section = document.querySelector('section');
const undo = document.querySelector('footer button');
const buttons = names.map((name,i)=>{
 const b=document.createElement('button');
 b.innerHTML='<b>'+name+'</b><span>'+roles[i]+'</span><strong></strong><i></i><em></em>';
 b.onclick=()=>{render(name);send(name)};
 section.append(b);return b;
});
function render(choice){
 const total=choice?4:3;
 document.querySelector('small').textContent='Sample vote · '+total+' votes cast';
 buttons.forEach((b,i)=>{
  const selected=choice===names[i];
  b.setAttribute('aria-pressed',String(selected));
  b.querySelector('strong').textContent=selected?'2 votes':'1 vote';
  b.querySelector('i').style.width=(selected?200:100)/total+'%';
  b.querySelector('em').textContent=selected?'✓ Your vote':'Vote for '+names[i];
 });
 undo.hidden=!choice;
 document.querySelector('output').textContent=choice?choice+' leads with 2 of 4 votes. See Discussion host on the board.':'It’s a tie. Cast the deciding vote.';
}
undo.onclick=()=>{render(null);send(null)};
addEventListener('message',e=>{if(e.source===parent && e.data?.type==='sample:result' && (e.data.choice===null || names.includes(e.data.choice)))render(e.data.choice)});
render(null);send('ready');
</script>`;
