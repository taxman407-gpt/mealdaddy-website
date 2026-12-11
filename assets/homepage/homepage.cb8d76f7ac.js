
    const backToTop = document.querySelector('.back-to-top');
    function updateBackToTop() {
      backToTop.hidden = window.scrollY < 300;
    }
    window.addEventListener('scroll', updateBackToTop, { passive:true });
    window.addEventListener('pageshow', updateBackToTop);
    updateBackToTop();
    const mainNav = document.getElementById('site-navigation');
    const menuButton = document.querySelector('header .menu');
    function showMenu(open) {
      mainNav.classList.toggle('open', open);
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    }
    menuButton.addEventListener('click', () => showMenu(!mainNav.classList.contains('open')));
    mainNav.addEventListener('click', event => { if (event.target.closest('a')) showMenu(false); });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && mainNav.classList.contains('open')) {
        showMenu(false);
        menuButton.focus();
      }
    });
    const samples={home:{k:'Make a plan that fits tonight',h:'Dinner starts with what you already have.',p:'Tell MealDaddy what’s in the pantry, how much time you have, and what sounds good. Get recipe ideas and practical swaps that work with your preferences.',tags:['Pantry Planning','Recipes','Flexible portions'],alt:'Meal planning with fresh ingredients'},grocery:{k:'Make the grocery run count',h:'Shop with a plan that fits your budget.',p:'Bring your pantry, family preferences, budget, and servings into the same plan. Build a list around meals you’re actually likely to make.',tags:['Grocery list','Budget aware','Less guesswork'],alt:'Fresh foods for a grocery plan'},restaurant:{k:'Go out with a little more confidence',h:'Find an order that fits your goals.',p:'Restaurant Mode can help you explore nearby choices, look at menus, and customize an order before you get to the counter.',tags:['Restaurant Mode','Menu ideas','Map & directions'],alt:'Restaurant meal choices'},progress:{k:'Get a clearer look at your day',h:'Notice the patterns, not just one plate.',p:'Review your meal entries alongside nutrition estimates, fiber, hydration, and reports. Make adjustments that feel practical for your next meal.',tags:['Meal history','Daily reports','Progress view'],alt:'Meal tracking and daily progress'}};
    document.querySelectorAll('[data-scenario]').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('[data-scenario]').forEach(x=>x.classList.remove('active'));b.classList.add('active');const s=samples[b.dataset.scenario];document.getElementById('scenarioKicker').textContent=s.k;document.getElementById('scenarioTitle').textContent=s.h;document.getElementById('scenarioCopy').textContent=s.p;document.getElementById('scenarioTags').innerHTML=s.tags.map(t=>`<span class="tag">${t}</span>`).join('');const im=document.getElementById('scenarioImage');im.style.opacity='.3';setTimeout(()=>{im.alt=s.alt;im.style.opacity='1'},120)}));
    const frame = document.querySelector(".today-frame");
    const links = [...document.querySelectorAll(".capture-nav a")];
    const panels = links.map(link => document.getElementById(link.hash.slice(1)));
    function markPosition() {
      const atEnd = frame.scrollTop + frame.clientHeight >= frame.scrollHeight - 2;
      const active = atEnd ? panels.length - 1 : panels.reduce((current,panel,index) => panel.offsetTop <= frame.scrollTop + 12 ? index : current, 0);
      links.forEach((link,index) => index === active ? link.setAttribute("aria-current","location") : link.removeAttribute("aria-current"));
    }
    links.forEach((link,index) => link.addEventListener("click",event => {
      event.preventDefault();
      frame.scrollTo({top:panels[index].offsetTop, behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
    }));
    frame.addEventListener("scroll",markPosition,{passive:true});
    function openPolicy() {
      const detail = document.getElementById(location.hash.slice(1));
      if (detail?.matches(".site-policies details")) detail.open = true;
    }
    document.querySelectorAll('a[href^="#policy-"]').forEach(link=>link.addEventListener("click",()=>{ document.getElementById(link.hash.slice(1)).open = true; }));
    window.addEventListener("hashchange",openPolicy); openPolicy();
    const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('visible');io.unobserve(e.target)}}),{threshold:.12});document.querySelectorAll('.reveal').forEach(e=>io.observe(e));
  