/* =========================================================
   كلية الفنون التطبيقية — جامعة بنها
   app.js · v6.0
   ========================================================= */
(function () {
  'use strict';

  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* تفعيل الأنيميشن فقط عند توفر JS — المحتوى يظل ظاهرًا بدونها */
  document.documentElement.classList.add('js-anim');
  if (!('IntersectionObserver' in window)) document.documentElement.classList.add('reveal-all');

  /* ---------------------------------------------------------
     البيانات
     --------------------------------------------------------- */
  var DEPARTMENTS = [
    {
      name: 'قسم الغزل والنسيج والتريكو',
      short: 'الغزل والنسيج',
      title: 'الخيط ينسج الفكرة.',
      description: 'تلتقي الألياف واللون لتنسج نسيجًا يحمل ملمسًا وفكرة. هنا تتعلم كيف تتحوّل الخامة إلى سطح، والسطح إلى تجربة تُلمس بالعين قبل اليد.',
      tags: ['ألياف', 'تركيب نسجي', 'تريكو', 'صباغة'],
      image: 'assets/dept-1.webp',
      alt: 'ماكينة نسيج وخيوط بألوان دافئة',
      accent: '#73e2ce',
      category: 'tech',
      facts: [['4 سنوات', 'مدة الدراسة'], ['6 معامل', 'تدريب عملي']],
      careers: 'مصانع النسيج · تطوير الخامات · التريكو الصناعي'
    },
    {
      name: 'قسم طباعة المنسوجات',
      short: 'طباعة المنسوجات',
      title: 'اللون حين يصبح بصمة.',
      description: 'من الشاشة الحريرية إلى الطباعة الرقمية، تتعلّم كيف تبني الوحدة الزخرفية وتكرّرها، وكيف يتحوّل اللون إلى هوية تُلبس وتُرى.',
      tags: ['شاشة حريرية', 'طباعة رقمية', 'زخرفة', 'صباغة'],
      image: 'assets/dept-2.webp',
      alt: 'أقمشة مطبوعة بألوان زاهية',
      accent: '#f3a17e',
      category: 'art',
      facts: [['4 سنوات', 'مدة الدراسة'], ['5 معامل', 'طباعة وصباغة']],
      careers: 'استوديوهات طباعة · تصميم أقمشة · علامات أزياء'
    },
    {
      name: 'قسم التصميم الداخلي',
      short: 'التصميم الداخلي',
      title: 'المساحة تصبح إحساسًا.',
      description: 'الضوء والفراغ والملمس ثلاثة أعمدة تبني بها مكانًا يشبه من يسكنه. من المخطط إلى المجسم، تتعلّم كيف تُترجم الاحتياج إلى مساحة.',
      tags: ['فراغ', 'إضاءة', 'خامات', 'نماذج'],
      image: 'assets/dept-3.webp',
      alt: 'مساحة داخلية دافئة بإضاءة طبيعية',
      accent: '#d8be79',
      category: 'design',
      facts: [['4 سنوات', 'مدة الدراسة'], ['4 استوديوهات', 'تصميم متكامل']],
      careers: 'مكاتب تصميم · تنفيذ داخلي · عرض مسرحي'
    },
    {
      name: 'قسم التصميم الصناعي',
      short: 'التصميم الصناعي',
      title: 'الشكل يخدم الوظيفة.',
      description: 'من الفكرة على الورق إلى المنتج في اليد: تبحث عن الحل الأبسط الذي يجمع الجمال بالجدوى، وتختبره حتى يصبح قابلًا للتصنيع.',
      tags: ['منتج', 'إيرغونوميا', 'نماذج أولية', 'خامات'],
      image: 'assets/dept-4.webp',
      alt: 'نماذج منتجات صناعية على طاولة عمل',
      accent: '#9bb9f7',
      category: 'design',
      facts: [['4 سنوات', 'مدة الدراسة'], ['3 ورش', 'نماذج وتصنيع']],
      careers: 'تطوير منتجات · استوديوهات صناعية · تصميم أثاث'
    },
    {
      name: 'قسم الملابس والموضة',
      short: 'الملابس والموضة',
      title: 'القصّة تحكي شخصية.',
      description: 'الباترون والقماش والحركة: ثلاث تفاصيل تصنع الفرق بين ثوب وثوب. هنا تتعلم بناء المجموعة من أول رسم إلى آخر غرزة.',
      tags: ['باترون', 'حياكة', 'مجموعة', 'موضة'],
      image: 'assets/dept-5.webp',
      alt: 'أقمشة وأدوات خياطة في استوديو موضة',
      accent: '#c8a9d8',
      category: 'design',
      facts: [['4 سنوات', 'مدة الدراسة'], ['2 استوديو', 'تصميم أزياء']],
      careers: 'دور أزياء · تصميم مسرحي · إنتاج ملابس'
    },
    {
      name: 'قسم المعادن والحلي',
      short: 'المعادن والحلي',
      title: 'المعدن يلين أمام الفكرة.',
      description: 'بالنار والطرق والتشطيب، يتحوّل المعدن من مادة صامتة إلى قطعة تحمل قصة. تتعلم الدقة، والصبر، واحترام حدود الخامة.',
      tags: ['طرق', 'صب', 'تشطيب', 'حلي'],
      image: 'assets/dept-6.webp',
      alt: 'حلي معدنية مصنوعة يدويًا',
      accent: '#e4b875',
      category: 'tech',
      facts: [['4 سنوات', 'مدة الدراسة'], ['3 ورش', 'معادن وحلي']],
      careers: 'ورش حلي · ترميم معادن · تصميم مجوهرات'
    },
    {
      name: 'قسم النحت والترميم',
      short: 'النحت والترميم',
      title: 'الحجم يوقظ الذاكرة.',
      description: 'من الطين إلى الحجر، ومن الأثر إلى إعادته: تتعلم كيف تقرأ الشكل في الفراغ، وكيف تحفظ ما يستحق أن يبقى.',
      tags: ['نحت', 'مجسم', 'ترميم', 'خامات'],
      image: 'assets/dept-7.webp',
      alt: 'منحوتة حجرية في ورشة نحت',
      accent: '#e68f75',
      category: 'art',
      facts: [['4 سنوات', 'مدة الدراسة'], ['2 ورش', 'نحت وترميم']],
      careers: 'استوديوهات نحت · ترميم آثار · تنفيذ مجسمات'
    },
    {
      name: 'قسم الإعلان والنشر',
      short: 'الإعلان والنشر',
      title: 'الفكرة تُقنع حين تُرى.',
      description: 'من الصفحة المطبوعة إلى الحملة الرقمية، تتعلم كيف تبني رسالة واضحة، وتختار الصورة والكلمة التي تجعل الناس تتوقف وتنتبه.',
      tags: ['هوية', 'حملات', 'تايبوغرافي', 'نشر'],
      image: 'assets/dept-8.webp',
      alt: 'ملصقات ومطبوعات إعلانية على حائط',
      accent: '#8fd0e6',
      category: 'art',
      facts: [['4 سنوات', 'مدة الدراسة'], ['4 استوديوهات', 'إعلان ونشر']],
      careers: 'وكالات إعلان · تصميم تحريري · إدارة هوية'
    }
  ];

  var COUNT = DEPARTMENTS.length;
  var STEP = 24;                 // درجة بين البطاقات
  var RADIUS = 430;

  var stage = $('#experienceStage');
  var experience = $('#experience');
  var carousel = $('#deptCarousel');
  var story = $('#deptStory');
  var nav = $('#deptNav');
  var currentEl = $('#deptCurrent');
  var chapterFill = $('#chapterFill');
  var favBtn = $('#deptFavBtn');
  var favLabel = $('#deptFavLabel');

  var cards = [];
  var activeIndex = -1;
  var targetProgress = 0;
  var shownProgress = 0;
  var velocity = 0;
  var rafId = null;
  var asleep = true;

  /* ---------------------------------------------------------
     المفضلة
     --------------------------------------------------------- */
  var FAV_KEY = 'aa_favs_v6';
  var favorites = [];
  try { favorites = JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); } catch (e) { favorites = []; }
  favorites = favorites.filter(function (i) { return typeof i === 'number' && i >= 0 && i < COUNT; });

  function saveFavorites() {
    try { localStorage.setItem(FAV_KEY, JSON.stringify(favorites)); } catch (e) {}
    updateFavUI();
  }
  function isFav(i) { return favorites.indexOf(i) !== -1; }
  function toggleFav(i) {
    var at = favorites.indexOf(i);
    if (at === -1) { favorites.push(i); toast('أُضيف «' + DEPARTMENTS[i].short + '» إلى المفضلة'); }
    else { favorites.splice(at, 1); toast('أُزيل «' + DEPARTMENTS[i].short + '» من المفضلة'); }
    saveFavorites();
  }
  function updateFavUI() {
    var n = favorites.length;
    var badge = $('#favCount');
    if (badge) badge.textContent = n;
    $$('.tile-fav').forEach(function (b) {
      var on = isFav(Number(b.dataset.dept));
      b.classList.toggle('is-fav', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (favBtn && activeIndex > -1) {
      var on2 = isFav(activeIndex);
      favBtn.setAttribute('aria-pressed', on2 ? 'true' : 'false');
      if (favLabel) favLabel.textContent = on2 ? 'في المفضلة' : 'أضف للمفضلة';
    }
  }

  /* ---------------------------------------------------------
     بناء بطاقات الكاروسيل
     --------------------------------------------------------- */
  /* تحميل مسبق لكل صور الأقسام حتى لا يحدث فراغ أو تعليق أثناء التنقل */
  function preloadDeptImages() {
    DEPARTMENTS.forEach(function (d) {
      var img = new Image();
      img.decoding = 'async';
      img.src = d.image;
    });
  }

  function buildCarousel() {
    if (!carousel) return;
    carousel.innerHTML = '';
    cards = [];
    DEPARTMENTS.forEach(function (d, i) {
      var card = document.createElement('article');
      card.className = 'dept-card';
      card.setAttribute('role', 'listitem');
      card.style.setProperty('--card-accent', d.accent);
      card.dataset.index = i;
      card.innerHTML =
        '<div class="dept-card-inner">' +
          '<img src="' + d.image + '" alt="' + d.alt + '" width="1024" height="1024" loading="eager" decoding="async" fetchpriority="' + (i < 2 ? 'high' : 'low') + '" draggable="false">' +
          '<span class="dept-card-shade"></span>' +
          '<span class="dept-card-ring"></span>' +
          '<div class="dept-card-meta"><span>' + String(i + 1).padStart(2, '0') + ' · ' + categoryLabel(d.category) + '</span><h3>' + d.short + '</h3></div>' +
        '</div>' +
        '<span class="dept-card-glow"></span>';
      card.addEventListener('click', function () {
        if (Math.abs(velocity) > 0.4) return;
        goToDepartment(i);
      });
      carousel.appendChild(card);
      cards.push(card);
    });

    if (nav) {
      nav.innerHTML = '';
      DEPARTMENTS.forEach(function (d, i) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = String(i + 1).padStart(2, '0');
        b.setAttribute('aria-label', d.short);
        b.addEventListener('click', function () { goToDepartment(i); });
        nav.appendChild(b);
      });
    }
  }

  function categoryLabel(c) {
    return c === 'art' ? 'فنون بصرية' : c === 'design' ? 'تصميم' : 'تقنية وصناعة';
  }

  function positionCarousel(progress, vel) {
    var pos = progress * (COUNT - 1);
    var w = window.innerWidth;
    var radius = w < 700 ? 250 : w < 1100 ? 340 : RADIUS;
    var step = w < 700 ? 30 : STEP;
    var v = vel || 0;

    cards.forEach(function (card, i) {
      var delta = i - pos;
      var ad = Math.abs(delta);
      var angle = delta * step;
      var rad = angle * Math.PI / 180;
      var x = Math.sin(rad) * radius;
      var z = Math.cos(rad) * radius - radius;
      var y = -ad * 7;
      var rotY = -angle * 0.92;
      var rotZ = delta * -0.9 + clamp(v * 8, -6, 6);
      var scale = 1 - Math.min(ad, 5) * 0.045;
      var op = clamp(1 - ad / 4.4, 0.08, 1);

      card.style.transform =
        'translate(-50%, -50%) translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,' + z.toFixed(2) + 'px) ' +
        'rotateY(' + rotY.toFixed(2) + 'deg) rotateZ(' + rotZ.toFixed(2) + 'deg) scale(' + scale.toFixed(3) + ')';
      card.style.opacity = op.toFixed(3);
      card.style.zIndex = String(200 - Math.round(ad * 10));
      card.classList.toggle('is-active', Math.round(pos) === i);
    });
  }

  /* ---------------------------------------------------------
     تحديث القصة
     --------------------------------------------------------- */
  function updateStory(index) {
    if (index === activeIndex) return;
    activeIndex = index;
    var d = DEPARTMENTS[index];
    if (!d) return;

    if (stage) stage.style.setProperty('--active-accent', d.accent);

    var num = String(index + 1).padStart(2, '0');
    if (currentEl) currentEl.textContent = num;
    if ($('#deptStoryNumber')) $('#deptStoryNumber').textContent = num;
    if ($('#deptStoryName')) $('#deptStoryName').textContent = d.name;
    if ($('#deptStoryTitle')) $('#deptStoryTitle').textContent = d.title;
    if ($('#deptStoryDescription')) $('#deptStoryDescription').textContent = d.description;

    var tags = $('#deptStoryTags');
    if (tags) {
      tags.innerHTML = d.tags.map(function (t) { return '<li>' + t + '</li>'; }).join('');
    }
    var facts = $('#deptFacts');
    if (facts) {
      facts.innerHTML = d.facts.map(function (f) {
        return '<li><b>' + f[0] + '</b><span>' + f[1] + '</span></li>';
      }).join('');
    }

    $$('#deptNav button').forEach(function (b, i) {
      b.classList.toggle('is-active', i === index);
      b.setAttribute('aria-current', i === index ? 'true' : 'false');
    });

    if (story && !reduceMotion) {
      story.style.opacity = '0';
      story.style.transform = 'translateY(calc(-50% + 12px))';
      window.setTimeout(function () {
        story.style.opacity = '1';
        story.style.transform = '';
      }, 90);
    }
    updateFavUI();
  }

  /* ---------------------------------------------------------
     التمرير المرتبط بالمشهد
     --------------------------------------------------------- */
  function measure() {
    if (!experience) return;
    var rect = experience.getBoundingClientRect();
    var top = rect.top + window.scrollY;
    var dist = experience.offsetHeight - window.innerHeight;
    if (dist <= 0) return;
    var p = clamp((window.scrollY - top) / dist, 0, 1);
    targetProgress = p;
    if (chapterFill) chapterFill.style.width = (p * 100).toFixed(2) + '%';
    wake();
    scheduleSnap(rect, dist);
  }

  /* --- Snap: بعد توقف السكرول نثبّت على أقرب قسم كامل --- */
  var snapTimer = null;
  var snapLock = false;
  var dragging = false;

  function scheduleSnap(rect, dist) {
    /* تم تعطيل التثبيت التلقائي (snap) لأنه كان يسبب إحساس بتعليق السكرول */
    return;
    if (reduceMotion || snapLock || dragging) return;
    if (rect.top > 4 || rect.bottom < window.innerHeight - 4) return;
    if (snapTimer) window.clearTimeout(snapTimer);
    var yAt = window.scrollY;
    snapTimer = window.setTimeout(function () {
      if (snapLock || dragging) return;
      /* لو السكرول لسه ماشي (سحب سريع أو انتقال ناعم) منسحبش المستخدم */
      if (Math.abs(window.scrollY - yAt) > 2) return;
      var top = experience.getBoundingClientRect().top + window.scrollY;
      var p = clamp((window.scrollY - top) / dist, 0, 1);
      var stepPx = dist / (COUNT - 1);
      var nearest = Math.round(p * (COUNT - 1));
      var targetY = top + stepPx * nearest;
      var gap = Math.abs(targetY - window.scrollY);
      /* نثبّت فقط لو إحنا قريبين من قسم — مش نسحب المستخدم من مكان بعيد */
      if (gap < 3 || gap > stepPx * 0.42) return;
      snapLock = true;
      window.scrollTo({ top: targetY, behavior: 'smooth' });
      window.setTimeout(function () { snapLock = false; }, 620);
    }, 190);
  }

  function tick() {
    var diff = targetProgress - shownProgress;
    /* سبرينغ أسرع واستجابة أعلى: يلحق السكرول فورًا بدون إحساس بالتعليق */
    velocity = lerp(velocity, diff, 0.34);
    velocity = clamp(velocity, -0.12, 0.12);
    shownProgress += velocity;
    if (Math.abs(velocity) < 0.00004 && Math.abs(diff) < 0.00008) {
      shownProgress = targetProgress;
      velocity = 0;
      positionCarousel(shownProgress, 0);
      updateStory(Math.round(shownProgress * (COUNT - 1)));
      asleep = true;
      rafId = null;
      return;
    }
    positionCarousel(shownProgress, velocity);
    updateStory(Math.round(shownProgress * (COUNT - 1)));
    rafId = requestAnimationFrame(tick);
  }

  function wake() {
    if (asleep) {
      asleep = false;
      if (!rafId) rafId = requestAnimationFrame(tick);
    }
  }

  function goToDepartment(i) {
    i = clamp(i, 0, COUNT - 1);
    if (!experience) return;
    var top = experience.getBoundingClientRect().top + window.scrollY;
    var dist = experience.offsetHeight - window.innerHeight;
    var y = top + dist * (i / (COUNT - 1));
    window.scrollTo({ top: y, behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  /* ---------------------------------------------------------
     السحب على المشهد
     --------------------------------------------------------- */
  function bindDrag() {
    if (!stage) return;
    var startX = 0, startY = 0, moved = false;

    stage.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button, a, input, select, textarea')) return;
      dragging = true; moved = false;
      startX = e.clientX; startY = e.clientY;
      stage.setPointerCapture && stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var dx = e.clientX - startX;
      var dy = e.clientY - startY;
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) moved = true;
    });
    stage.addEventListener('pointerup', function (e) {
      if (!dragging) return;
      dragging = false;
      var dx = e.clientX - startX;
      var dy = e.clientY - startY;
      if (!moved || Math.abs(dx) < 55 || Math.abs(dy) > Math.abs(dx) * 1.4) return;
      // RTL: السحب لليسار => التالي
      goToDepartment(activeIndex + (dx < 0 ? 1 : -1));
    });
    stage.addEventListener('pointercancel', function () { dragging = false; });

    window.addEventListener('keydown', function (e) {
      if (!experience) return;
      var r = experience.getBoundingClientRect();
      if (r.top > window.innerHeight * 0.6 || r.bottom < window.innerHeight * 0.4) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); goToDepartment(activeIndex + 1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); goToDepartment(activeIndex - 1); }
    });
  }

  /* ---------------------------------------------------------
     استكشف الأقسام
     --------------------------------------------------------- */
  var exploreFilter = 'all';

  function buildExplore() {
    var grid = $('#deptGrid');
    if (!grid) return;
    grid.innerHTML = DEPARTMENTS.map(function (d, i) {
      return '' +
        '<article class="dept-tile" data-cat="' + d.category + '" data-dept="' + i + '" style="--tile-accent:' + d.accent + '" data-tilt>' +
          '<div class="dept-tile-media">' +
            '<img src="' + d.image + '" alt="' + d.alt + '" loading="lazy">' +
            '<span class="dept-tile-cat">' + categoryLabel(d.category) + '</span>' +
            '<span class="dept-tile-num">' + String(i + 1).padStart(2, '0') + '</span>' +
          '</div>' +
          '<div class="dept-tile-body">' +
            '<h3>' + d.short + '</h3>' +
            '<p>' + d.description + '</p>' +
            '<div class="dept-tile-tags">' + d.tags.map(function (t) { return '<span>' + t + '</span>'; }).join('') + '</div>' +
            '<div class="dept-tile-actions">' +
              '<button class="tile-fav" type="button" data-dept="' + i + '" aria-label="أضف ' + d.short + ' للمفضلة" aria-pressed="false"><svg class="ico"><use href="#i-heart"/></svg></button>' +
              '<a class="tile-open" href="#experience" data-open-dept="' + i + '">اكتشف القسم <svg class="ico"><use href="#i-arrow"/></svg></a>' +
            '</div>' +
          '</div>' +
        '</article>';
    }).join('');

    grid.addEventListener('click', function (e) {
      var fav = e.target.closest('.tile-fav');
      if (fav) { e.preventDefault(); toggleFav(Number(fav.dataset.dept)); return; }
      var open = e.target.closest('[data-open-dept]');
      if (open) {
        e.preventDefault();
        goToDepartment(Number(open.dataset.openDept));
      }
    });

    bindTilt();
    updateFavUI();
    applyExploreFilter(exploreFilter);
  }

  function applyExploreFilter(f) {
    exploreFilter = f;
    var shown = 0;
    $$('#deptGrid .dept-tile').forEach(function (t) {
      var ok = f === 'all' || t.dataset.cat === f;
      t.classList.toggle('is-hidden', !ok);
      if (ok) shown++;
    });
    var count = $('#deptFilterCount');
    if (count) count.textContent = shown + (shown === 1 ? ' قسم' : ' أقسام');
    $$('#deptFilters .chip').forEach(function (c) {
      var on = c.dataset.filter === f;
      c.classList.toggle('is-active', on);
      c.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function bindFilters() {
    var f = $('#deptFilters');
    if (f) f.addEventListener('click', function (e) {
      var chip = e.target.closest('.chip');
      if (chip) applyExploreFilter(chip.dataset.filter);
    });
    var g = $('#galleryFilters');
    if (g) g.addEventListener('click', function (e) {
      var chip = e.target.closest('.chip');
      if (!chip) return;
      galleryFilter = chip.dataset.filter;
      $$('#galleryFilters .chip').forEach(function (c) {
        var on = c === chip;
        c.classList.toggle('is-active', on);
        c.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      renderGallery();
    });
  }

  /* ---------------------------------------------------------
     المعرض + اللايت بوكس
     --------------------------------------------------------- */
  var galleryFilter = 'all';
  var galleryItems = [];
  var lightboxIndex = 0;

  function buildGalleryData() {
    /* صور الأقسام فقط (1024px) — واضحة تمامًا بدون أي لقطات مصغّرة مموّهة */
    galleryItems = DEPARTMENTS.map(function (d, i) {
      return { src: d.image, alt: d.alt, cap: d.short + ' — ' + d.title, cat: d.category, dept: i };
    });
  }

  function renderGallery() {
    var grid = $('#galleryGrid');
    if (!grid) return;
    var list = galleryItems.filter(function (g) { return galleryFilter === 'all' || g.cat === galleryFilter; });
    grid.innerHTML = list.map(function (g, i) {
      return '<button class="gallery-item" type="button" data-gi="' + i + '" aria-label="تكبير: ' + g.cap + '">' +
        '<img src="' + g.src + '" alt="' + g.alt + '" loading="lazy">' +
        '<span class="gallery-cap"><span>' + g.cap + '</span><svg class="ico"><use href="#i-plus"/></svg></span>' +
      '</button>';
    }).join('');
    grid.dataset.total = String(list.length);
    grid._list = list;
  }

  function openLightbox(i) {
    var grid = $('#galleryGrid');
    var list = grid && grid._list ? grid._list : [];
    if (!list.length) return;
    lightboxIndex = (i + list.length) % list.length;
    var item = list[lightboxIndex];
    var img = $('#lightboxImg');
    if (img) { img.src = item.src; img.alt = item.alt; }
    if ($('#lightboxCap')) $('#lightboxCap').textContent = item.cap;
    if ($('#lightboxCount')) $('#lightboxCount').textContent = (lightboxIndex + 1) + ' / ' + list.length;
    openOverlay($('#lightbox'));
  }

  function navLightbox(dir) {
    var grid = $('#galleryGrid');
    var list = grid && grid._list ? grid._list : [];
    if (!list.length) return;
    lightboxIndex = (lightboxIndex + dir + list.length) % list.length;
    var item = list[lightboxIndex];
    var img = $('#lightboxImg');
    if (img) {
      img.style.opacity = '0';
      window.setTimeout(function () {
        img.src = item.src; img.alt = item.alt; img.style.opacity = '1';
      }, 120);
    }
    if ($('#lightboxCap')) $('#lightboxCap').textContent = item.cap;
    if ($('#lightboxCount')) $('#lightboxCount').textContent = (lightboxIndex + 1) + ' / ' + list.length;
  }

  function bindGallery() {
    var grid = $('#galleryGrid');
    if (grid) grid.addEventListener('click', function (e) {
      var b = e.target.closest('.gallery-item');
      if (b) openLightbox(Number(b.dataset.gi));
    });
    var prev = $('#galleryPrev'), next = $('#galleryNext');
    if (prev) prev.addEventListener('click', function () { shiftGallery(-1); });
    if (next) next.addEventListener('click', function () { shiftGallery(1); });

    $$('#lightbox [data-nav]').forEach(function (b) {
      b.addEventListener('click', function () { navLightbox(Number(b.dataset.nav)); });
    });
  }

  function shiftGallery(dir) {
    var grid = $('#galleryGrid');
    if (!grid) return;
    var list = grid._list || [];
    if (!list.length) return;
    var idx = dir > 0 ? 0 : list.length - 1;
    openLightbox(idx);
  }

  /* ---------------------------------------------------------
     آراء الطلاب
     --------------------------------------------------------- */
  var VOICES = [];
  var voiceIndex = 0;

  function voiceList() { return VOICES.concat(window.__ARTNEST_EXTRA_REVIEWS || []); }

  function buildVoices() {
    var track = $('#voicesTrack');
    if (!track) return;
    var list = voiceList();
    if (!list.length) {
      track.innerHTML = '<article class="voice-card"><blockquote style="opacity:.75">لسه مفيش آراء — أول ما طالب يشارك رأيه من داخل المنصة هيظهر هنا.</blockquote></article>';
      var d0 = $('#voicesDots'); if (d0) d0.innerHTML = '';
      return;
    }
    track.innerHTML = list.map(function (v) {
      return '<article class="voice-card">' +
        '<span class="voice-quote"><svg class="ico"><use href="#i-quote"/></svg></span>' +
        '<blockquote>' + v.q + '</blockquote>' +
        '<div class="voice-foot">' +
          (v.photo ? '<span class="voice-avatar" style="background-image:url(' + "'" + v.photo + "'" + ');background-size:cover;background-position:center;color:transparent">' + v.n.charAt(0) + '</span>' : '<span class="voice-avatar">' + v.n.charAt(0) + '</span>') +
          '<span class="voice-who"><b>' + v.n + '</b><span>' + v.r + '</span></span>' +
          '<span class="voice-stars">' + Array(v.s).fill('<svg class="ico"><use href="#i-star"/></svg>').join('') + '</span>' +
        '</div>' +
      '</article>';
    }).join('');

    var dots = $('#voicesDots');
    if (dots) {
      dots.innerHTML = list.map(function (v, i) {
        return '<button type="button" data-vi="' + i + '" aria-label="رأي ' + (i + 1) + '"' + (i === 0 ? ' class="is-active"' : '') + '></button>';
      }).join('');
      dots.addEventListener('click', function (e) {
        var b = e.target.closest('[data-vi]');
        if (b) setVoice(Number(b.dataset.vi));
      });
    }
    var prev = $('#voicePrev'), next = $('#voiceNext');
    if (prev) prev.addEventListener('click', function () { setVoice(voiceIndex - 1); });
    if (next) next.addEventListener('click', function () { setVoice(voiceIndex + 1); });

    // swipe
    var vp = $('.voices-viewport');
    if (vp) {
      var sx = 0;
      vp.addEventListener('pointerdown', function (e) { sx = e.clientX; });
      vp.addEventListener('pointerup', function (e) {
        var dx = e.clientX - sx;
        if (Math.abs(dx) > 50) setVoice(voiceIndex + (dx < 0 ? 1 : -1));
      });
    }

    // auto-rotate every 5s, pause on hover
    if (window.__voiceTimer) clearInterval(window.__voiceTimer);
    var shell = $('#voices');
    var paused = false;
    if (shell) {
      shell.addEventListener('mouseenter', function () { paused = true; });
      shell.addEventListener('mouseleave', function () { paused = false; });
    }
    if (list.length > 1) {
      window.__voiceTimer = setInterval(function () {
        if (!paused) setVoice(voiceIndex + 1);
      }, 5000);
    }
  }

  window.__ARTNEST_REFRESH_REVIEWS = function () {
    try { voiceIndex = 0; buildVoices(); setVoice(0); } catch (e) {}
  };

  function setVoice(i) {
    var list = voiceList();
    voiceIndex = (i + list.length) % list.length;
    var track = $('#voicesTrack');
    if (track) track.style.transform = 'translateX(' + (-voiceIndex * 100) + '%)';
    $$('#voicesDots button').forEach(function (b, k) {
      b.classList.toggle('is-active', k === voiceIndex);
      b.setAttribute('aria-selected', k === voiceIndex ? 'true' : 'false');
    });
  }

  /* ---------------------------------------------------------
     العدّ التنازلي
     --------------------------------------------------------- */
  function initCountdown() {
    var box = $('#countdown');
    if (!box) return;
    var now = new Date();
    var target = new Date(now.getFullYear(), 8, 15, 9, 0, 0);
    if (target.getTime() < now.getTime()) target = new Date(now.getFullYear() + 1, 8, 15, 9, 0, 0);

    function pad(n) { return String(Math.max(0, n)).padStart(2, '0'); }
    function update() {
      var diff = Math.max(0, target.getTime() - Date.now());
      var d = Math.floor(diff / 86400000);
      var h = Math.floor(diff % 86400000 / 3600000);
      var m = Math.floor(diff % 3600000 / 60000);
      var s = Math.floor(diff % 60000 / 1000);
      var el;
      if ((el = box.querySelector('[data-cd="d"]'))) el.textContent = pad(d);
      if ((el = box.querySelector('[data-cd="h"]'))) el.textContent = pad(h);
      if ((el = box.querySelector('[data-cd="m"]'))) el.textContent = pad(m);
      if ((el = box.querySelector('[data-cd="s"]'))) el.textContent = pad(s);
    }
    update();
    window.setInterval(update, 1000);
  }

  /* ---------------------------------------------------------
     حاسبة المعدل
     --------------------------------------------------------- */
  var GRADES = [
    { label: 'A+', pts: 4.0 }, { label: 'A', pts: 3.75 }, { label: 'A-', pts: 3.5 },
    { label: 'B+', pts: 3.25 }, { label: 'B', pts: 3.0 }, { label: 'B-', pts: 2.75 },
    { label: 'C+', pts: 2.5 }, { label: 'C', pts: 2.25 }, { label: 'C-', pts: 2.0 },
    { label: 'D', pts: 1.5 }, { label: 'F', pts: 0 }
  ];

  function addGpaRow(name, grade, hours) {
    var rows = $('#gpaRows');
    if (!rows) return;
    var row = document.createElement('div');
    row.className = 'gpa-row';
    row.innerHTML =
      '<input type="text" placeholder="اسم المقرر" value="' + (name || '') + '" aria-label="اسم المقرر">' +
      '<select aria-label="التقدير">' + GRADES.map(function (g) {
        return '<option value="' + g.pts + '"' + (grade === g.pts ? ' selected' : '') + '>' + g.label + '</option>';
      }).join('') + '</select>' +
      '<input type="number" min="1" max="12" step="1" placeholder="ساعات" value="' + (hours || 3) + '" aria-label="الساعات المعتمدة">' +
      '<button class="gpa-del" type="button" aria-label="حذف المقرر"><svg class="ico"><use href="#i-close"/></svg></button>';
    rows.appendChild(row);
    row.querySelectorAll('input,select').forEach(function (inp) { inp.addEventListener('input', calcGpa); });
    row.querySelector('.gpa-del').addEventListener('click', function () {
      if (rows.children.length <= 1) { row.querySelectorAll('input').forEach(function (i) { i.value = ''; }); }
      else row.remove();
      calcGpa();
    });
    calcGpa();
  }

  function calcGpa() {
    var rows = $$('#gpaRows .gpa-row');
    var totalPts = 0, totalH = 0;
    rows.forEach(function (r) {
      var sel = r.querySelector('select');
      var hIn = r.querySelector('input[type="number"]');
      var h = parseFloat(hIn.value) || 0;
      if (h > 0 && sel) { totalPts += parseFloat(sel.value) * h; totalH += h; }
    });
    var gpa = totalH > 0 ? totalPts / totalH : 0;
    var val = $('#gpaValue'), grade = $('#gpaGrade'), hrs = $('#gpaHours');
    if (val) val.textContent = totalH > 0 ? gpa.toFixed(2) : '—';
    if (hrs) hrs.textContent = totalH;
    if (grade) {
      var g = '—';
      if (totalH > 0) {
        if (gpa >= 3.85) g = 'امتياز مرتفع';
        else if (gpa >= 3.5) g = 'امتياز';
        else if (gpa >= 3.0) g = 'جيد جدًا';
        else if (gpa >= 2.5) g = 'جيد';
        else if (gpa >= 2.0) g = 'مقبول';
        else g = 'ضعيف';
      }
      grade.textContent = g;
    }
  }

  function initGpa() {
    var open = $('#gpaOpen');
    if (open) open.addEventListener('click', function () {
      var rows = $('#gpaRows');
      if (rows && !rows.children.length) {
        addGpaRow('تصميم 1', 4.0, 3);
        addGpaRow('خامات', 3.5, 2);
        addGpaRow('ورش', 3.75, 3);
      }
      openOverlay($('#gpaModal'));
    });
    var add = $('#gpaAdd');
    if (add) add.addEventListener('click', function () { addGpaRow('', 4.0, 3); });
    var reset = $('#gpaReset');
    if (reset) reset.addEventListener('click', function () {
      var rows = $('#gpaRows');
      if (rows) rows.innerHTML = '';
      addGpaRow('تصميم 1', 4.0, 3);
      addGpaRow('خامات', 3.5, 2);
      toast('تمت إعادة ضبط الحاسبة');
    });
  }

  /* ---------------------------------------------------------
     الاختبار
     --------------------------------------------------------- */
  var QUIZ = [
    { q: 'لو عندك يوم فاضي، تبدأ بإيه؟', o: [
      { t: 'أرسم وألوّن وأجرّب خامات', w: { 1: 2, 7: 1, 6: 1 } },
      { t: 'أعيد ترتيب أوضتي وأشوف الإضاءة', w: { 2: 3, 3: 1 } },
      { t: 'أفكّ حاجة وأركّبها من جديد', w: { 3: 2, 5: 2, 0: 1 } },
      { t: 'أصمّم تيشيرت أو مجموعة لبس', w: { 4: 3, 1: 1 } }
    ]},
    { q: 'أكتر حاجة بتلفت نظرك؟', o: [
      { t: 'ملمس القماش وطريقة نسجه', w: { 0: 3, 1: 1 } },
      { t: 'ملصق أو إعلان فكرته ذكية', w: { 7: 3, 1: 1 } },
      { t: 'قطعة أثاث شكلها مريح وعملي', w: { 3: 3, 2: 1 } },
      { t: 'حلية أو قطعة معدن متشطّبة', w: { 5: 3, 6: 1 } }
    ]},
    { q: 'إيه أسلوبك في الشغل؟', o: [
      { t: 'أبدأ بالرسم والاسكتش', w: { 1: 2, 4: 2, 7: 1 } },
      { t: 'أعمل مجسم أو نموذج بسرعة', w: { 3: 2, 2: 2, 6: 1 } },
      { t: 'أجرّب بالخامة نفسها لحد ما تظبط', w: { 0: 2, 5: 2, 6: 1 } },
      { t: 'أبحث وأكتب الفكرة الأول', w: { 7: 2, 2: 1, 4: 1 } }
    ]},
    { q: 'المشروع اللي تحب تشوفه في معرض؟', o: [
      { t: 'سجادة أو نسيج بشكل جديد', w: { 0: 3, 1: 1 } },
      { t: 'غرفة كاملة بتصميمها وإضاءتها', w: { 2: 3, 3: 1 } },
      { t: 'منتج يومي أعدنا تصميمه', w: { 3: 3, 5: 1 } },
      { t: 'حملة إعلانية أو مجلة', w: { 7: 3, 4: 1 } }
    ]},
    { q: 'لو هتشتغل في مكان واحد لسنة، تختار؟', o: [
      { t: 'مصنع أو ورشة كبيرة', w: { 0: 2, 3: 2, 5: 1 } },
      { t: 'استوديو تصميم هادي', w: { 2: 2, 3: 2, 7: 1 } },
      { t: 'ورشة حرفية بإيدين اتنين', w: { 5: 2, 6: 2, 1: 1 } },
      { t: 'وكالة إعلانات فيها حركة', w: { 7: 3, 4: 1 } }
    ]}
  ];
  var quizStep = 0;
  var quizScores = {};
  var quizPicked = -1;

  function openQuiz() {
    quizStep = 0; quizScores = {}; quizPicked = -1;
    renderQuiz();
    openOverlay($('#quizModal'));
  }

  function renderQuiz() {
    var body = $('#quizBody');
    if (!body) return;
    if (quizStep >= QUIZ.length) { renderQuizResult(); return; }
    var q = QUIZ[quizStep];
    body.innerHTML =
      '<div class="quiz-progress"><i style="width:' + ((quizStep / QUIZ.length) * 100) + '%"></i></div>' +
      '<p class="quiz-step">السؤال ' + (quizStep + 1) + ' من ' + QUIZ.length + '</p>' +
      '<h4 class="quiz-q">' + q.q + '</h4>' +
      '<div class="quiz-options">' + q.o.map(function (o, i) {
        return '<button class="quiz-option" type="button" data-qi="' + i + '">' + o.t + '</button>';
      }).join('') + '</div>';

    $$('#quizBody .quiz-option').forEach(function (b) {
      b.addEventListener('click', function () {
        $$('#quizBody .quiz-option').forEach(function (x) { x.classList.remove('is-picked'); });
        b.classList.add('is-picked');
        quizPicked = Number(b.dataset.qi);
        window.setTimeout(function () {
          var opt = q.o[quizPicked];
          Object.keys(opt.w).forEach(function (k) {
            quizScores[k] = (quizScores[k] || 0) + opt.w[k];
          });
          quizStep++;
          renderQuiz();
        }, 220);
      });
    });
  }

  function renderQuizResult() {
    var best = 0, bestScore = -1;
    Object.keys(quizScores).forEach(function (k) {
      if (quizScores[k] > bestScore) { bestScore = quizScores[k]; best = Number(k); }
    });
    if (bestScore <= 0) best = 3;
    var d = DEPARTMENTS[best];
    var body = $('#quizBody');
    body.innerHTML =
      '<div class="quiz-result">' +
        '<span class="qr-badge">نتيجتك</span>' +
        '<img src="' + d.image + '" alt="' + d.alt + '">' +
        '<h4>' + d.name + '</h4>' +
        '<p>' + d.title + ' — ' + d.description + '</p>' +
        '<div class="qr-actions">' +
          '<button class="btn btn--primary" type="button" id="quizGo">اكتشف القسم <span class="btn-arrow">←</span></button>' +
          '<button class="btn btn--ghost" type="button" id="quizAgain">أعد الاختبار</button>' +
        '</div>' +
      '</div>';
    var go = $('#quizGo');
    if (go) go.addEventListener('click', function () {
      closeOverlay($('#quizModal'));
      window.setTimeout(function () { goToDepartment(best); }, 250);
    });
    var again = $('#quizAgain');
    if (again) again.addEventListener('click', openQuiz);
  }

  /* ---------------------------------------------------------
     البحث السريع (Command palette)
     --------------------------------------------------------- */
  var paletteItems = [];
  var paletteIndex = 0;
  var paletteFiltered = [];

  function buildPalette() {
    paletteItems = [
      { t: 'الرئيسية', s: 'أعلى الصفحة', href: '#hero', ico: 'i-spark' },
      { t: 'مشهد الأقسام', s: 'الكاروسيل ثلاثي الأبعاد', href: '#experience', ico: 'i-layers' },
      { t: 'استكشف الأقسام', s: 'الثمانية أقسام بالتفصيل', href: '#explore', ico: 'i-grid' },
      { t: 'رحلتك الأكاديمية', s: 'من التقديم حتى التخرج', href: '#journey', ico: 'i-book' },
      { t: 'أدوات الطالب', s: 'حاسبة المعدل والمواعيد', href: '#tools', ico: 'i-calc' },
      { t: 'المعرض', s: 'لمحة بصرية عن الأعمال', href: '#gallery', ico: 'i-play' },
      { t: 'آراء الطلاب', s: 'تجارب من داخل الكلية', href: '#voices', ico: 'i-quote' },
      { t: 'الأسئلة الشائعة', s: 'إجابات سريعة', href: '#faq', ico: 'i-search' },
      { t: 'تواصل معنا', s: 'نموذج الاستفسارات', href: '#contact', ico: 'i-mail' }
    ];
    DEPARTMENTS.forEach(function (d, i) {
      paletteItems.push({ t: d.short, s: 'قسم · ' + categoryLabel(d.category), action: function () { goToDepartment(i); }, ico: 'i-layers' });
    });
    paletteItems.push({ t: 'حاسبة المعدل التراكمي', s: 'أداة تفاعلية', action: function () { $('#gpaOpen').click(); }, ico: 'i-calc' });
    paletteItems.push({ t: 'اختبار القسم المناسب', s: '٥ أسئلة · دقيقة', action: openQuiz, ico: 'i-spark' });
    paletteItems.push({ t: 'الأقسام المفضلة', s: 'قائمتك المحفوظة', action: function () { openFavorites(); }, ico: 'i-heart' });
    paletteItems.push({ t: 'تبديل الوضع الليلي / النهاري', s: 'المظهر', action: toggleTheme, ico: 'i-moon' });
  }

  function openPalette() {
    openOverlay($('#palette'));
    var input = $('#paletteInput');
    if (input) { input.value = ''; input.focus(); }
    renderPalette('');
  }

  function renderPalette(q) {
    q = (q || '').trim().toLowerCase();
    paletteFiltered = paletteItems.filter(function (it) {
      return !q || (it.t + ' ' + it.s).toLowerCase().indexOf(q) !== -1;
    });
    paletteIndex = 0;
    var box = $('#paletteResults');
    if (!box) return;
    if (!paletteFiltered.length) {
      box.innerHTML = '<p class="palette-empty">لا توجد نتائج مطابقة — جرّب كلمة أخرى.</p>';
      return;
    }
    box.innerHTML = paletteFiltered.map(function (it, i) {
      return '<button class="palette-item' + (i === 0 ? ' is-selected' : '') + '" type="button" data-pi="' + i + '">' +
        '<span class="pi-ico"><svg class="ico"><use href="#' + it.ico + '"/></svg></span>' +
        '<span class="pi-txt"><b>' + it.t + '</b><small>' + it.s + '</small></span>' +
        '<span class="pi-kbd">↵</span>' +
      '</button>';
    }).join('');
  }

  function runPaletteItem(i) {
    var it = paletteFiltered[i];
    if (!it) return;
    closeOverlay($('#palette'));
    window.setTimeout(function () {
      if (it.action) it.action();
      else if (it.href) {
        var el = $(it.href);
        if (el) el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      }
    }, 180);
  }

  function movePalette(dir) {
    if (!paletteFiltered.length) return;
    paletteIndex = (paletteIndex + dir + paletteFiltered.length) % paletteFiltered.length;
    $$('#paletteResults .palette-item').forEach(function (b, i) {
      b.classList.toggle('is-selected', i === paletteIndex);
      if (i === paletteIndex) b.scrollIntoView({ block: 'nearest' });
    });
  }

  function initPalette() {
    buildPalette();
    var triggers = ['#searchTrigger', '#dockSearch'];
    triggers.forEach(function (sel) {
      var b = $(sel);
      if (b) b.addEventListener('click', openPalette);
    });
    var input = $('#paletteInput');
    if (input) {
      input.addEventListener('input', function () { renderPalette(input.value); });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); movePalette(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); movePalette(-1); }
        else if (e.key === 'Enter') { e.preventDefault(); runPaletteItem(paletteIndex); }
      });
    }
    var results = $('#paletteResults');
    if (results) results.addEventListener('click', function (e) {
      var b = e.target.closest('[data-pi]');
      if (b) runPaletteItem(Number(b.dataset.pi));
    });
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if ($('#palette').classList.contains('is-open')) closeOverlay($('#palette'));
        else openPalette();
      }
    });
  }

  /* ---------------------------------------------------------
     المفضلة (نافذة)
     --------------------------------------------------------- */
  function openFavorites() {
    var body = $('#favBody');
    if (!body) return;
    if (!favorites.length) {
      body.innerHTML = '<p class="fav-empty">لم تضف أي قسم بعد.<br>اضغط على القلب في أي بطاقة قسم لإضافته هنا.</p>';
    } else {
      body.innerHTML = '<div class="fav-list">' + favorites.map(function (i) {
        var d = DEPARTMENTS[i];
        return '<div class="fav-item">' +
          '<img src="' + d.image + '" alt="' + d.alt + '">' +
          '<div><b>' + d.short + '</b><span>' + d.title + '</span></div>' +
          '<button class="tile-fav is-fav" type="button" data-fav-open="' + i + '" aria-label="اكتشف القسم"><svg class="ico"><use href="#i-arrow"/></svg></button>' +
        '</div>';
      }).join('') + '</div>';
    }
    openOverlay($('#favModal'));
  }

  function initFavoritesModal() {
    var d = $('#dockFav');
    if (d) d.addEventListener('click', openFavorites);
    var body = $('#favBody');
    if (body) body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-fav-open]');
      if (!b) return;
      closeOverlay($('#favModal'));
      window.setTimeout(function () { goToDepartment(Number(b.dataset.favOpen)); }, 250);
    });
    if (favBtn) favBtn.addEventListener('click', function () {
      if (activeIndex > -1) toggleFav(activeIndex);
    });
  }

  /* ---------------------------------------------------------
     النوافذ
     --------------------------------------------------------- */
  var openStack = [];
  var lastFocus = null;

  function openOverlay(el) {
    if (!el) return;
    lastFocus = document.activeElement;
    el.classList.add('is-open');
    el.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    if (openStack.indexOf(el) === -1) openStack.push(el);
    var focusable = el.querySelector('input, button, [href], select, textarea');
    window.setTimeout(function () { if (focusable) focusable.focus(); }, 80);
  }

  function closeOverlay(el) {
    if (!el) return;
    el.classList.remove('is-open');
    el.setAttribute('aria-hidden', 'true');
    openStack = openStack.filter(function (x) { return x !== el; });
    if (!openStack.length) {
      document.body.style.overflow = '';
      if (!document.querySelector('.modal.is-open, .palette.is-open, .lightbox.is-open')) {
        document.documentElement.classList.remove('modal-open');
      }
    }
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) {} }
  }

  function initOverlays() {
    document.addEventListener('click', function (e) {
      var closer = e.target.closest('[data-close]');
      if (closer) {
        var modal = closer.closest('.modal, .palette, .lightbox');
        if (modal) closeOverlay(modal);
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (openStack.length) closeOverlay(openStack[openStack.length - 1]);
        if ($('#mobileMenu').classList.contains('is-open')) setMobileMenu(false);
      }
      if (e.key === 'ArrowLeft' && $('#lightbox').classList.contains('is-open')) navLightbox(1);
      if (e.key === 'ArrowRight' && $('#lightbox').classList.contains('is-open')) navLightbox(-1);
    });

    var pairs = [
      ['#joinBtn', '#joinModal'], ['#joinBtn2', '#joinModal'], ['#joinBtnM', '#joinModal'],
      ['#loginBtn', '#loginModal'], ['#loginBtn2', '#loginModal'], ['#loginBtnM', '#loginModal']
    ];
    pairs.forEach(function (p) {
      var b = $(p[0]);
      if (b) b.addEventListener('click', function () {
        setMobileMenu(false);
        var m = $(p[1]);
        if (m) {
          var form = m.querySelector('form');
          var success = m.querySelector('.modal-success');
          if (form) form.hidden = false;
          if (success) success.hidden = true;
          openOverlay(m);
        }
      });
    });

    var quizBtn = $('#quizBtn');
    if (quizBtn) quizBtn.addEventListener('click', openQuiz);
  }

  /* ---------------------------------------------------------
     الفورمات
     --------------------------------------------------------- */
  function setFieldError(input, msg) {
    var field = input.closest('.field');
    if (!field) return;
    var err = field.querySelector('.field-error');
    if (msg) { field.classList.add('has-error'); if (err) err.textContent = msg; }
    else { field.classList.remove('has-error'); if (err) err.textContent = ''; }
  }

  function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v); }

  function bindForm(form, opts) {
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var ok = true;
      $$('input, textarea, select', form).forEach(function (inp) {
        if (!inp.required && !inp.value) return;
        var v = inp.value.trim();
        var msg = '';
        if (inp.required && !v) msg = 'هذا الحقل مطلوب.';
        else if (inp.type === 'email' && !validEmail(v)) msg = 'اكتب بريدًا إلكترونيًا صحيحًا.';
        else if (inp.type === 'password' && v.length < 6) msg = 'كلمة المرور ٦ أحرف على الأقل.';
        else if (inp.type === 'tel' && !/^01[0-9]{9}$/.test(v.replace(/[^\d]/g, ''))) msg = 'اكتب رقم واتساب مصري صحيح من ١١ رقم يبدأ بـ 01.';
        else if (inp.tagName === 'SELECT' && !v) msg = 'اختر من القائمة.';
        if (msg) { ok = false; setFieldError(inp, msg); }
        else setFieldError(inp, '');
      });
      if (!ok) return;
      if (opts && opts.success) opts.success(form);
    });
    $$('input, textarea, select', form).forEach(function (inp) {
      inp.addEventListener('input', function () { setFieldError(inp, ''); });
      inp.addEventListener('change', function () { setFieldError(inp, ''); });
    });
  }

  function initForms() {
    var jDept = $('#jDept');
    if (jDept) {
      DEPARTMENTS.forEach(function (d, i) {
        var o = document.createElement('option');
        o.value = String(i);
        o.textContent = d.short;
        jDept.appendChild(o);
      });
    }

    bindForm($('#contactForm'), {
      success: function (form) {
        var nameEl = $('#cName'), phoneEl = $('#cWhats'), msgEl = $('#cMsg');
        var rec = {
          id: 'inq_' + Date.now() + Math.floor(Math.random() * 900 + 100),
          name: nameEl ? nameEl.value.trim() : '',
          phone: phoneEl ? phoneEl.value.replace(/[^\d]/g, '') : '',
          msg: msgEl ? msgEl.value.trim() : '',
          at: new Date().toISOString(),
          status: 'new'
        };
        try {
          var list = JSON.parse(localStorage.getItem('artnest_inquiries_v1') || '[]');
          if (!Array.isArray(list)) list = [];
          list.unshift(rec);
          localStorage.setItem('artnest_inquiries_v1', JSON.stringify(list));
        } catch (e) {}
        toast('وصلت رسالتك — هنرد عليك على الواتساب في أقرب وقت.');
        toast('وصلت رسالتك — سنرد عليك في أقرب وقت.');
        form.reset();
      }
    });

    var nl = $('#newsletterForm');
    if (nl) nl.addEventListener('submit', function (e) {
      e.preventDefault();
      var inp = $('#nlEmail');
      var note = $('#nlNote');
      var v = inp ? inp.value.trim() : '';
      if (!validEmail(v)) {
        if (note) { note.textContent = 'اكتب بريدًا صحيحًا للمتابعة.'; note.style.color = '#e5776b'; }
        return;
      }
      if (note) { note.textContent = 'تم الاشتراك — أهلًا بك في النشرة.'; note.style.color = ''; }
      if (inp) inp.value = '';
      toast('تم تسجيل بريدك في النشرة');
    });
  }

  /* ---------------------------------------------------------
     الأسئلة الشائعة
     --------------------------------------------------------- */
  function initFaq() {
    var input = $('#faqSearch');
    if (!input) return;
    var items = $$('#faqList .faq-item');
    input.addEventListener('input', function () {
      var q = input.value.trim().toLowerCase();
      var shown = 0;
      items.forEach(function (it) {
        var txt = it.textContent.toLowerCase();
        var ok = !q || txt.indexOf(q) !== -1;
        it.classList.toggle('is-hidden', !ok);
        if (ok) shown++;
        if (q && ok) it.setAttribute('open', '');
        if (!q) it.removeAttribute('open');
      });
      var count = $('#faqSearchCount');
      if (count) count.textContent = q ? shown + ' نتيجة' : '';
      var empty = $('#faqEmpty');
      if (empty) empty.hidden = shown !== 0;
    });
  }

  /* ---------------------------------------------------------
     الوضع الليلي
     --------------------------------------------------------- */
  function applyTheme(t) {
    if (t !== 'light' && t !== 'dark') t = 'light';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('artnest_theme', t); localStorage.setItem('aa_theme', t); } catch (e) {}
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f4f1e9' : '#061214');
    var btn = $('#themeToggle');
    if (btn) btn.setAttribute('aria-label', t === 'light' ? 'التبديل إلى الوضع الليلي' : 'التبديل إلى الوضع النهاري');
  }
  function toggleTheme() {
    var cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    applyTheme(cur);
    toast(cur === 'light' ? 'الوضع النهاري' : 'الوضع الليلي');
  }
  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem('artnest_theme'); } catch (e) {}
    applyTheme(saved === 'dark' ? 'dark' : 'light');
    ['#themeToggle', '#dockTheme'].forEach(function (sel) {
      var b = $(sel);
      if (b) b.addEventListener('click', toggleTheme);
    });
  }

  /* ---------------------------------------------------------
     الهيدر / القائمة / الدوك
     --------------------------------------------------------- */
  function initHeader() {
    var header = $('#siteHeader');
    var dock = $('#dock');
    var progress = $('#scrollProgress');
    var lastY = window.scrollY;

    function onScroll() {
      var y = window.scrollY;
      if (header) header.classList.toggle('is-scrolled', y > 24);
      if (dock) dock.classList.toggle('is-visible', y > 620);
      if (progress) {
        var h = document.documentElement.scrollHeight - window.innerHeight;
        progress.style.width = (h > 0 ? (y / h) * 100 : 0) + '%';
      }
      lastY = y;
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    var top = $('#dockTop');
    if (top) top.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    });

    var toggle = $('#navToggle');
    if (toggle) toggle.addEventListener('click', function () {
      setMobileMenu(!$('#mobileMenu').classList.contains('is-open'));
    });
    $$('#mobileMenu a').forEach(function (a) {
      a.addEventListener('click', function () { setMobileMenu(false); });
    });
    var menu = $('#mobileMenu');
    if (menu) menu.addEventListener('click', function (e) {
      if (e.target === menu) setMobileMenu(false);
    });
  }

  function setMobileMenu(open) {
    var menu = $('#mobileMenu');
    var toggle = $('#navToggle');
    if (!menu) return;
    menu.classList.toggle('is-open', open);
    menu.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (toggle) {
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'إغلاق القائمة' : 'فتح القائمة');
    }
    document.body.style.overflow = open ? 'hidden' : (openStack.length ? 'hidden' : '');
  }

  /* ---------------------------------------------------------
     الظهور عند التمرير + العدادات + التايملاين
     --------------------------------------------------------- */
  function initReveal() {
    var els = $$('[data-reveal]');
    if (!('IntersectionObserver' in window) || reduceMotion) {
      els.forEach(function (el) { el.classList.add('is-revealed'); });
      return;
    }
    // تأخير متدرج داخل نفس الحاوية
    $$('.dept-grid, .stats-grid, .bento, .news-grid, .outro-features, .timeline').forEach(function (group) {
      $$('[data-reveal]', group).forEach(function (el, i) {
        el.style.setProperty('--d', Math.min(i * 70, 420) + 'ms');
      });
    });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add('is-revealed');
          io.unobserve(en.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    els.forEach(function (el) { io.observe(el); });
  }

  function initCounters() {
    var nums = $$('.stat-num [data-count], [data-count].stat-num');
    if (!nums.length) return;
    if (!('IntersectionObserver' in window)) {
      nums.forEach(function (n) { n.textContent = n.dataset.count; });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var el = en.target;
        var target = Number(el.dataset.count);
        var start = performance.now();
        var dur = 1500;
        function step(now) {
          var p = clamp((now - start) / dur, 0, 1);
          var eased = 1 - Math.pow(1 - p, 3);
          el.textContent = String(Math.round(target * eased));
          if (p < 1) requestAnimationFrame(step);
          else el.textContent = String(target);
        }
        requestAnimationFrame(step);
        io.unobserve(el);
      });
    }, { threshold: 0.5 });
    nums.forEach(function (n) { io.observe(n); });
  }

  function initTimeline() {
    var tl = $('#timeline');
    if (!tl) return;
    var items = $$('.timeline-item', tl);
    function update() {
      var r = tl.getBoundingClientRect();
      var vh = window.innerHeight;
      var p = clamp((vh * 0.62 - r.top) / r.height, 0, 1);
      tl.style.setProperty('--jp', (p * 100).toFixed(1) + '%');
      var mid = vh * 0.58;
      items.forEach(function (it) {
        var ir = it.getBoundingClientRect();
        var center = ir.top + ir.height / 2;
        it.classList.toggle('is-passed', center < mid - 30);
        it.classList.toggle('is-current', Math.abs(center - mid) <= 60);
      });
    }
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
  }

  /* ---------------------------------------------------------
     Scrollspy
     --------------------------------------------------------- */
  function initScrollspy() {
    var links = $$('.main-nav .nav-link');
    if (!links.length) return;
    var map = {};
    links.forEach(function (l) {
      var id = l.getAttribute('href');
      if (id && id.charAt(0) === '#') map[id.slice(1)] = l;
    });
    var sections = Object.keys(map).map(function (id) { return document.getElementById(id); }).filter(Boolean);
    if (!('IntersectionObserver' in window)) return;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        links.forEach(function (l) { l.classList.remove('is-active'); });
        var l = map[en.target.id];
        if (l) l.classList.add('is-active');
      });
    }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 });
    sections.forEach(function (s) { io.observe(s); });
  }

  /* ---------------------------------------------------------
     تأثيرات الماوس: مغناطيس / ميل / توهج / بارالاكس
     --------------------------------------------------------- */
  function bindMagnetic() {
    if (reduceMotion || window.matchMedia('(hover:none)').matches) return;
    $$('.magnetic').forEach(function (el) {
      el.addEventListener('mousemove', function (e) {
        var r = el.getBoundingClientRect();
        var x = (e.clientX - r.left - r.width / 2) / r.width;
        var y = (e.clientY - r.top - r.height / 2) / r.height;
        el.style.transform = 'translate(' + (x * 8).toFixed(2) + 'px,' + (y * 6).toFixed(2) + 'px)';
        el.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100) + '%');
        el.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100) + '%');
      });
      el.addEventListener('mouseleave', function () { el.style.transform = ''; });
    });
  }

  function bindTilt() {
    if (reduceMotion || window.matchMedia('(hover:none)').matches) return;
    $$('[data-tilt]').forEach(function (el) {
      if (el._tiltBound) return;
      el._tiltBound = true;
      el.addEventListener('mousemove', function (e) {
        var r = el.getBoundingClientRect();
        var x = (e.clientX - r.left) / r.width - 0.5;
        var y = (e.clientY - r.top) / r.height - 0.5;
        el.style.transform = 'perspective(900px) rotateY(' + (x * 7).toFixed(2) + 'deg) rotateX(' + (-y * 7).toFixed(2) + 'deg) translateY(-3px)';
      });
      el.addEventListener('mouseleave', function () { el.style.transform = ''; });
    });
  }

  function initCursorGlow() {
    var glow = $('#cursorGlow');
    if (!glow || reduceMotion || window.matchMedia('(hover:none)').matches) return;
    var tx = 0, ty = 0, cx = 0, cy = 0, on = false;
    document.addEventListener('mousemove', function (e) {
      tx = e.clientX; ty = e.clientY;
      if (!on) { on = true; glow.classList.add('is-on'); }
    });
    (function loop() {
      cx = lerp(cx, tx, 0.12); cy = lerp(cy, ty, 0.12);
      glow.style.transform = 'translate(' + cx.toFixed(1) + 'px,' + cy.toFixed(1) + 'px) translate(-50%,-50%)';
      requestAnimationFrame(loop);
    })();
  }

  function initHeroParallax() {
    var hero = $('#hero');
    var visual = $('.hero-visual');
    if (!hero || !visual) return;
    var frames = $$('.hero-frame', visual);
    var mx = 0, my = 0, sy = 0, curX = 0, curY = 0;
    if (!reduceMotion && !window.matchMedia('(hover:none)').matches) {
      hero.addEventListener('mousemove', function (e) {
        var r = hero.getBoundingClientRect();
        mx = (e.clientX - r.left) / r.width - 0.5;
        my = (e.clientY - r.top) / r.height - 0.5;
      });
      hero.addEventListener('mouseleave', function () { mx = 0; my = 0; });
    }
    window.addEventListener('scroll', function () { sy = window.scrollY; }, { passive: true });
    (function loop() {
      curX = lerp(curX, mx, 0.08);
      curY = lerp(curY, my, 0.08);
      frames.forEach(function (f) {
        var d = Number(f.dataset.depth || 14);
        var ty = clamp(sy * 0.035, 0, 60) * (d / 30);
        f.style.transform = 'translate3d(' + (-curX * d).toFixed(2) + 'px,' + (-curY * d + ty).toFixed(2) + 'px,0)';
      });
      requestAnimationFrame(loop);
    })();
  }

  /* ---------------------------------------------------------
     الهيرو كولاج
     --------------------------------------------------------- */
  function buildHeroCollage() {
    var box = $('#heroCollage');
    if (!box) return;
    var order = [0, 2, 4, 6, 1, 3, 5, 7];
    box.innerHTML = order.map(function (i) {
      return '<img src="assets/collage-' + (i + 1) + '.webp" alt="" loading="lazy" aria-hidden="true">';
    }).join('');
  }

  /* ---------------------------------------------------------
     التوست
     --------------------------------------------------------- */
  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { el.classList.remove('is-visible'); }, 3200);
  }

  function initToasts() {
    document.addEventListener('click', function (e) {
      var t = e.target.closest('[data-toast]');
      if (!t) return;
      if (t.tagName === 'A' && (t.getAttribute('href') === '#' || t.getAttribute('href') === '')) e.preventDefault();
      toast(t.dataset.toast);
    });
  }

  /* ---------------------------------------------------------
     روابط الأقسام في الفوتر
     --------------------------------------------------------- */
  function initDeptLinks() {
    $$('[data-dept-link]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        var i = Number(a.dataset.deptLink);
        var tile = $('#deptGrid .dept-tile[data-dept="' + i + '"]');
        if (tile) {
          tile.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
          tile.style.borderColor = DEPARTMENTS[i].accent;
          window.setTimeout(function () { tile.style.borderColor = ''; }, 1800);
        }
      });
    });
    var exploreBtn = $('#deptExploreBtn');
    if (exploreBtn) exploreBtn.addEventListener('click', function () {
      var i = activeIndex > -1 ? activeIndex : 0;
      var tile = $('#deptGrid .dept-tile[data-dept="' + i + '"]');
      if (tile) {
        tile.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
        tile.style.borderColor = DEPARTMENTS[i].accent;
        window.setTimeout(function () { tile.style.borderColor = ''; }, 1800);
      }
    });
  }

  /* ---------------------------------------------------------
     التحميل
     --------------------------------------------------------- */
  function initPreloader() {
    var pre = $('#preloader');
    if (!pre) { document.body.classList.remove('is-loading'); return; }
    var count = $('#preloaderCount');
    var bar = pre.querySelector('.preloader-bar i');
    var p = 0;
    var timer = window.setInterval(function () {
      p += Math.random() * 13 + 5;
      if (p > 100) p = 100;
      if (count) count.textContent = String(Math.round(p));
      if (bar) bar.style.width = p + '%';
      if (p >= 100) {
        window.clearInterval(timer);
        window.setTimeout(function () {
          pre.classList.add('is-done');
          document.body.classList.remove('is-loading');
          window.setTimeout(function () { pre.style.display = 'none'; }, 900);
          measure();
          wake();
        }, 260);
      }
    }, 110);
  }

  /* ---------------------------------------------------------
     الإقلاع
     --------------------------------------------------------- */
  function init() {
    buildHeroCollage();
    buildCarousel();
    buildExplore();
    buildGalleryData();
    renderGallery();
    buildVoices();
    initCountdown();
    initGpa();
    initPalette();
    initFavoritesModal();
    initOverlays();
    initForms();
    initFaq();
    initTheme();
    initHeader();
    initReveal();
    initCounters();
    initTimeline();
    initScrollspy();
    bindMagnetic();
    bindTilt();
    initCursorGlow();
    initHeroParallax();
    initToasts();
    initDeptLinks();
    bindFilters();
    bindGallery();
    bindDrag();

    var year = $('#year');
    if (year) year.textContent = new Date().getFullYear();

    positionCarousel(0, 0);
    updateStory(0);
    measure();

    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', function () {
      measure();
      wake();
    });
    window.addEventListener('load', function () { measure(); wake(); });

    /* شبكة أمان: لو نظام الظهور لم يعمل لأي سبب، أظهر كل المحتوى */
    window.setTimeout(function () {
      if (!document.querySelector('[data-reveal].is-revealed')) {
        document.documentElement.classList.add('reveal-all');
      }
    }, 6000);

    initPreloader();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
