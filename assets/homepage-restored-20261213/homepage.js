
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
    document.querySelectorAll('[data-scenario]').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('[data-scenario]').forEach(x=>x.classList.remove('active'));b.classList.add('active');const s=samples[b.dataset.scenario];document.getElementById('scenarioKicker').textContent=s.k;document.getElementById('scenarioTitle').textContent=s.h;document.getElementById('scenarioCopy').textContent=s.p;document.getElementById('scenarioTags').innerHTML=s.tags.map(t=>`<span class="tag">${t}</span>`).join('');const im=document.getElementById('scenarioImage');im.alt=s.alt}));
    function openPolicy() {
      const detail = document.getElementById(location.hash.slice(1));
      if (detail?.matches(".site-policies details")) detail.open = true;
    }
    document.querySelectorAll('a[href^="#policy-"]').forEach(link=>link.addEventListener("click",()=>{ document.getElementById(link.hash.slice(1)).open = true; }));
    window.addEventListener("hashchange",openPolicy); openPolicy();
    const pagePosition = document.getElementById('page-position');
    const sectionMenu = document.getElementById('rail-sections');
    const railLabel = document.querySelector('.rail-current');
    const sectionLinks = Array.from(sectionMenu.querySelectorAll('a'));
    const sections = sectionLinks.filter(link => link.hash)
      .map(link => ({element:document.getElementById(link.hash.slice(1)), name:link.textContent}))
      .filter(section => section.element);
    const scrollPage = document.scrollingElement;

    function scrollDistance() {
      return Math.max(0, scrollPage.scrollHeight - scrollPage.clientHeight);
    }
    function syncPagePosition() {
      const distance = scrollDistance();
      const fraction = distance ? Math.min(1, Math.max(0, scrollPage.scrollTop / distance)) : 0;
      pagePosition.disabled = distance === 0;
      pagePosition.value = Math.round(fraction * Number(pagePosition.max));
      let name = 'Home';
      {
        for (const section of sections) {
          if (section.element.getBoundingClientRect().top <= 90) name = section.name;
        }
        if (fraction === 1) name = 'End of page';
      }
      railLabel.textContent = name;
      pagePosition.setAttribute('aria-valuetext', name + ', ' + Math.round(fraction * 100) + '%');
    }
    pagePosition.addEventListener('input', () => {
      window.scrollTo(0, scrollDistance() * pagePosition.valueAsNumber / Number(pagePosition.max));
      syncPagePosition();
    });
    pagePosition.addEventListener('keydown', event => {
      const distance = scrollDistance();
      const jumps = {ArrowDown:64, ArrowUp:-64, PageDown:scrollPage.clientHeight, PageUp:-scrollPage.clientHeight,
        Home:-distance, End:distance};
      if (!(event.key in jumps)) return;
      event.preventDefault();
      window.scrollBy(0, jumps[event.key]);
      syncPagePosition();
    });
    sectionMenu.addEventListener('click', event => {
      const link = event.target.closest('a');
      if (!link) return;
      sectionMenu.open = false;
      sectionMenu.querySelector('summary').focus({preventScroll:true});
      if (link.hash) {
        const dest = document.getElementById(link.hash.slice(1));
        if (dest?.matches('.site-policies details')) dest.open = true;
        // Wait for the normal hash route to reveal the destination when leaving account access.
        requestAnimationFrame(() => { if (dest?.getClientRects().length) dest.scrollIntoView({block:'start'}); });
      }
    });
    document.addEventListener('pointerdown', event => {
      if (!sectionMenu.contains(event.target)) sectionMenu.open = false;
    });
    sectionMenu.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        sectionMenu.open = false;
        sectionMenu.querySelector('summary').focus();
      }
    });
    window.addEventListener('scroll', syncPagePosition, {passive:true});
    window.addEventListener('resize', syncPagePosition);
    window.addEventListener('pageshow', syncPagePosition);
    if ('ResizeObserver' in window) new ResizeObserver(syncPagePosition).observe(document.body);
    syncPagePosition();
  