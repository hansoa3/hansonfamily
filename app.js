/* ==========================================================================
   Our Family Heritage — Interactive Application Logic
   Pages: Home · Interactive Family Tree · Migration Map · Artifacts · Timeline
   ========================================================================== */

(function () {
  const DATA = window.FAMILY_DATA;
  if (!DATA) return;

  const { meta, branches, genLabels, genOrder, people, families, sources, artifacts, journeys, timeline, didYouKnow } = DATA;

  // Build quick family indexes
  const parentsOf = {};
  const childrenOf = {};
  const spousesOf = {};
  families.forEach((f) => {
    const pList = [f.husb, f.wife].filter(Boolean);
    if (f.husb && f.wife) {
      (spousesOf[f.husb] = spousesOf[f.husb] || []).push({ id: f.wife, fam: f });
      (spousesOf[f.wife] = spousesOf[f.wife] || []).push({ id: f.husb, fam: f });
    }
    f.chil.forEach((c) => {
      parentsOf[c] = { parents: pList, fam: f };
      pList.forEach((p) => {
        (childrenOf[p] = childrenOf[p] || []).push(c);
      });
    });
  });

  const artifactsById = Object.fromEntries(artifacts.map((a) => [a.id, a]));

  // Application State
  const state = {
    page: "home",
    treeMode: "graph", // "graph" | "list"
    treeBranch: "all",
    treeSearch: "",
    mayflowerOnly: false,
    nlOnly: false,
    artifactsOnly: false,
    selectedPersonId: "I48",
    zoom: 0.72,
    tx: 40,
    ty: 24,
    // Map state
    mapJourneyId: "all",
    tourIndex: -1,
    tourTimer: null,
    // Artifacts filters
    artCategory: "all",
    artBranch: "all",
    // Timeline filter
    tlBranch: "all",
  };

  let currentLayout = null;
  let leafletMap = null;
  let mapLayerGroup = null;
  let mapInitialized = false;

  // =========================================================================
  // UTILITIES
  // =========================================================================
  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function truncate(str, max) {
    if (!str) return "";
    return str.length > max ? str.slice(0, max - 1) + "…" : str;
  }

  function shortYears(p) {
    const b = p.birth ? (p.birth.match(/\d{4}/)?.[0] || p.birth) : "?";
    const d = p.death ? (p.death.match(/\d{4}/)?.[0] || p.death) : (p.id === "I4" ? "present" : "?");
    if (b === "?" && d === "?") return p.birthPlace ? truncate(p.birthPlace, 26) : "Dates TBD";
    if (d === "present") return `b. ${b}`;
    return `${b} – ${d}`;
  }

  function branchColor(key) {
    return (branches[key] || branches.all).color;
  }

  // Smooth curved arc between two lat/lng points for gorgeous migration routes
  function makeCurvedArc(p1, p2, steps = 28) {
    const lat1 = p1[0], lng1 = p1[1];
    const lat2 = p2[0], lng2 = p2[1];
    const midLat = (lat1 + lat2) / 2;
    const midLng = (lng1 + lng2) / 2;
    const dx = lng2 - lng1;
    const dy = lat2 - lat1;
    const dist = Math.hypot(dx, dy);
    // Curve gently northward across oceans & long legs
    const curve = Math.min(dist * 0.16, 10);
    const ctrlLat = midLat + (dist > 8 ? curve : curve * 0.45);
    const ctrlLng = midLng;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const lat = u * u * lat1 + 2 * u * t * ctrlLat + t * t * lat2;
      const lng = u * u * lng1 + 2 * u * t * ctrlLng + t * t * lng2;
      pts.push([lat, lng]);
    }
    return pts;
  }

  // =========================================================================
  // FONT SIZE ACCESSIBILITY (Persisted for Parents)
  // =========================================================================
  function initFontSize() {
    const saved = localStorage.getItem("family_font_size") || "normal";
    applyFontSize(saved);
    document.querySelectorAll(".text-size-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyFontSize(btn.dataset.size));
    });
  }

  function applyFontSize(size) {
    document.documentElement.setAttribute("data-font-size", size);
    localStorage.setItem("family_font_size", size);
    document.querySelectorAll(".text-size-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.size === size);
    });
  }

  // =========================================================================
  // ROUTING / NAVIGATION
  // =========================================================================
  function goToPage(page, opts = {}) {
    const valid = ["home", "tree", "map", "artifacts", "timeline"];
    if (!valid.includes(page)) page = "home";
    state.page = page;
    stopTourPlayback();

    document.querySelectorAll(".page").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `page-${page}`);
    });
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.nav === page);
    });

    if (window.location.hash !== `#${page}`) {
      history.replaceState(null, "", `#${page}`);
    }

    if (page === "tree") {
      if (opts.branch) {
        state.treeBranch = opts.branch;
        state.mayflowerOnly = false;
        state.nlOnly = false;
        state.artifactsOnly = false;
        updateTreeFilterUI();
      }
      if (opts.personId && people[opts.personId]) {
        state.selectedPersonId = opts.personId;
      }
      renderTree();
      renderPersonDrawer(state.selectedPersonId, Boolean(opts.openMobile));
      setTimeout(() => {
        if (opts.personId) {
          centerOnPerson(opts.personId);
        } else {
          fitTreeToView();
        }
      }, 40);
    } else if (page === "map") {
      if (opts.journeyId) {
        state.mapJourneyId = opts.journeyId;
        state.tourIndex = 0;
      }
      ensureMapInitialized();
      renderMapControls();
      renderMapRoutes();
      setTimeout(() => {
        if (leafletMap) leafletMap.invalidateSize();
        if (opts.journeyId && state.tourIndex >= 0) {
          focusTourStop(state.tourIndex);
        } else {
          fitMapToActiveJourneys();
        }
      }, 80);
    } else if (page === "artifacts") {
      renderArtifactsPage();
      if (opts.artifactId) {
        setTimeout(() => {
          const el = document.getElementById(opts.artifactId);
          if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 60);
      }
    } else if (page === "timeline") {
      renderTimelinePage();
    }

    if (!opts.artifactId) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }

  function jumpToPerson(personId) {
    const p = people[personId];
    if (!p) return;
    // If branch filter hides this person, switch back to All
    if (state.treeBranch !== "all" && p.branch !== state.treeBranch) {
      state.treeBranch = "all";
    }
    state.mayflowerOnly = false;
    state.nlOnly = false;
    state.artifactsOnly = false;
    state.treeSearch = "";
    const searchEl = document.getElementById("treeSearch");
    if (searchEl) searchEl.value = "";
    updateTreeFilterUI();
    goToPage("tree", { personId, openMobile: true });
  }

  // =========================================================================
  // PAGE 1: HOME
  // =========================================================================
  function renderHome() {
    // Stats strip
    const statsEl = document.getElementById("homeStats");
    statsEl.innerHTML = [
      { num: meta.totalPeople, label: "Verified Ancestors" },
      { num: meta.totalGenerations, label: "Generations (1620–2017)" },
      { num: meta.totalArtifacts, label: "Surviving Artifacts & Stories" },
      { num: meta.totalSources, label: "Historical Sources Cited" },
    ]
      .map(
        (s) => `
      <div class="stat-card">
        <div class="stat-num">${s.num}</div>
        <div class="stat-label">${s.label}</div>
      </div>`
      )
      .join("");

    // Four Grandparents cards
    const gpCards = [
      {
        id: "I1",
        role: "Paternal Grandfather",
        branch: "hanson",
        journey: "norway",
        origin: "🇳🇴 Rogaland & Telemark, Norway → Illinois → Iowa",
        blurb: "Born in Linn Grove, Iowa; U.S. Navy veteran (Korean Conflict) and Worth County Treasurer for 20 years. Traces back to a 1658 Norwegian bailiff and a 1471 timber loft in Telemark.",
      },
      {
        id: "I2",
        role: "Paternal Grandmother",
        branch: "albright",
        journey: "brethren",
        origin: "🇩🇪 Germany & PA/MD Brethren Valley → Polo, IL → Iowa",
        blurb: "Born in Polo, Illinois; Registered Nurse who married Jim Hanson in 1952. Both her Albright/Brumbaugh and Horton/Myers lines trace to the same Hagerstown, MD & Pennsylvania Brethren valley.",
      },
      {
        id: "I3",
        role: "Maternal Grandfather",
        branch: "parsons",
        journey: "mayflower",
        origin: "⛵ Mayflower (1620) & Colonial Virginia → Cloverland, WA",
        blurb: "Born in Cloverland, Washington; U.S. Air Force airman who met Lorraine in Newfoundland. Carries a verified DOUBLE descent from Mayflower Elder William Brewster plus Virginia House of Delegates roots.",
      },
      {
        id: "I4",
        role: "Maternal Grandmother",
        branch: "tulk",
        journey: "newfoundland",
        origin: "🏴󠁧󠁢󠁥󠁮󠁧󠁿 Dorset, England → Bonavista Bay, Newfoundland → WA",
        blurb: "Born in Newtown, Bonavista Bay, Newfoundland to second cousins George Tulk & Clara Davis. Traces through interwoven outport families to Dorset ship's mates and triple descent from Pinchard's Island pioneers.",
      },
    ];

    document.getElementById("grandparentsGrid").innerHTML = gpCards
      .map((g) => {
        const p = people[g.id];
        const color = branchColor(g.branch);
        return `
        <article class="gp-card" style="border-top-color:${color}">
          <span class="gp-role" style="color:${color}">${g.role}</span>
          <h3 class="gp-name">${esc(p.name)}${p.nick ? ` “${esc(p.nick)}”` : ""}</h3>
          <div class="gp-dates">${shortYears(p)}</div>
          <div class="gp-origin">${g.origin}</div>
          <p class="gp-bio">${g.blurb}</p>
          <div class="gp-actions">
            <button class="btn btn-primary btn-sm" data-tree-branch="${g.branch}" data-tree-person="${g.id}">🌳 View Tree Branch</button>
            <button class="btn btn-outline btn-sm" data-map-journey="${g.journey}">🗺️ Trace Journey</button>
          </div>
        </article>`;
      })
      .join("");

    // Did you know cards
    document.getElementById("didYouKnowGrid").innerHTML = didYouKnow
      .map(
        (f) => `
      <article class="fact-card">
        <div class="fact-head">
          <span class="fact-ico" aria-hidden="true">${f.icon}</span>
          <h3>${esc(f.title)}</h3>
        </div>
        <p>${esc(f.text)}</p>
        <button class="link-btn" data-jump-person="${f.personId}">See ${esc(people[f.personId]?.name || "Ancestor")} in the Family Tree →</button>
      </article>`
      )
      .join("");

    // Featured 4 artifacts preview
    const featured = artifacts.slice(0, 4);
    document.getElementById("homeArtifactsPreview").innerHTML = featured
      .map((a) => renderArtifactCardHTML(a, true))
      .join("");
  }

  // =========================================================================
  // PAGE 2: FAMILY TREE (VISUAL GRAPH + EASY READING LIST + STORY DRAWER)
  // =========================================================================
  const CARD_W = 216;
  const CARD_H = 86;
  const COUPLE_GAP = 22;
  const GROUP_GAP = 54;
  const ROW_H = 152;

  function initTreeControls() {
    // Mode switch
    document.getElementById("modeGraphBtn").addEventListener("click", () => {
      state.treeMode = "graph";
      updateTreeModeUI();
      renderTree();
      setTimeout(fitTreeToView, 30);
    });
    document.getElementById("modeListBtn").addEventListener("click", () => {
      state.treeMode = "list";
      updateTreeModeUI();
      renderTree();
    });

    // Search
    const searchEl = document.getElementById("treeSearch");
    const clearBtn = document.getElementById("clearTreeSearch");
    searchEl.addEventListener("input", () => {
      state.treeSearch = searchEl.value;
      clearBtn.classList.toggle("hidden", !state.treeSearch);
      renderTree();
    });
    clearBtn.addEventListener("click", () => {
      searchEl.value = "";
      state.treeSearch = "";
      clearBtn.classList.add("hidden");
      renderTree();
    });

    // Highlight chips
    document.getElementById("btnMayflower").addEventListener("click", () => {
      state.mayflowerOnly = !state.mayflowerOnly;
      if (state.mayflowerOnly) {
        state.nlOnly = false;
        state.artifactsOnly = false;
        state.treeBranch = "parsons";
        state.selectedPersonId = "I48";
      }
      updateTreeFilterUI();
      renderTree();
      renderPersonDrawer(state.selectedPersonId, false);
      setTimeout(fitTreeToView, 30);
    });

    document.getElementById("btnNewfoundland").addEventListener("click", () => {
      state.nlOnly = !state.nlOnly;
      if (state.nlOnly) {
        state.mayflowerOnly = false;
        state.artifactsOnly = false;
        state.treeBranch = "tulk";
        state.selectedPersonId = "I100";
      }
      updateTreeFilterUI();
      renderTree();
      renderPersonDrawer(state.selectedPersonId, false);
      setTimeout(fitTreeToView, 30);
    });

    document.getElementById("btnWithArtifacts").addEventListener("click", () => {
      state.artifactsOnly = !state.artifactsOnly;
      if (state.artifactsOnly) {
        state.mayflowerOnly = false;
        state.nlOnly = false;
      }
      updateTreeFilterUI();
      renderTree();
    });

    // Zoom controls
    document.getElementById("zoomInBtn").addEventListener("click", () => zoomBy(1.2));
    document.getElementById("zoomOutBtn").addEventListener("click", () => zoomBy(1 / 1.2));
    document.getElementById("fitTreeBtn").addEventListener("click", fitTreeToView);
    document.getElementById("centerGrandparentsBtn").addEventListener("click", () => {
      if (state.treeBranch !== "all") {
        const anchorByBranch = { hanson: "I1", albright: "I2", parsons: "I3", tulk: "I4" };
        centerOnPerson(anchorByBranch[state.treeBranch] || "I1");
      } else {
        centerOnPerson("I2");
      }
    });

    // Drawer controls
    document.getElementById("closeDrawerBtn").addEventListener("click", () => {
      document.getElementById("personDrawer").classList.remove("open-mobile");
    });
    document.getElementById("printPersonBtn").addEventListener("click", () => window.print());

    // Pan & Zoom on SVG
    const svg = document.getElementById("treeSvg");
    let dragging = false;
    let startX = 0, startY = 0, startTx = 0, startTy = 0;

    svg.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".node-card")) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      startTx = state.tx;
      startTy = state.ty;
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      state.tx = startTx + (e.clientX - startX);
      state.ty = startTy + (e.clientY - startY);
      applyTreeTransform();
    });
    svg.addEventListener("pointerup", () => (dragging = false));
    svg.addEventListener("pointercancel", () => (dragging = false));

    svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        const rect = svg.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const nextZoom = Math.max(0.2, Math.min(2.2, state.zoom * factor));
        const ratio = nextZoom / state.zoom;
        state.tx = mx - (mx - state.tx) * ratio;
        state.ty = my - (my - state.ty) * ratio;
        state.zoom = nextZoom;
        applyTreeTransform();
      },
      { passive: false }
    );

    renderTreeBranchPills();
    updateTreeModeUI();
    updateTreeFilterUI();
  }

  function renderTreeBranchPills() {
    const host = document.getElementById("treeBranchFilters");
    host.innerHTML = Object.entries(branches)
      .map(
        ([k, b]) => `
      <button class="filter-pill ${state.treeBranch === k ? "active" : ""}" data-branch="${k}">
        <span class="swatch" style="background:${b.color}"></span>${esc(b.short)}
      </button>`
      )
      .join("");
    host.querySelectorAll(".filter-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.treeBranch = btn.dataset.branch;
        state.mayflowerOnly = false;
        state.nlOnly = false;
        updateTreeFilterUI();
        renderTree();
        setTimeout(fitTreeToView, 30);
      });
    });
  }

  function updateTreeFilterUI() {
    document.querySelectorAll("#treeBranchFilters .filter-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.branch === state.treeBranch);
    });
    document.getElementById("btnMayflower").classList.toggle("active", state.mayflowerOnly);
    document.getElementById("btnNewfoundland").classList.toggle("active", state.nlOnly);
    document.getElementById("btnWithArtifacts").classList.toggle("active", state.artifactsOnly);
  }

  function updateTreeModeUI() {
    const isGraph = state.treeMode === "graph";
    document.getElementById("modeGraphBtn").classList.toggle("active", isGraph);
    document.getElementById("modeListBtn").classList.toggle("active", !isGraph);
    document.getElementById("treeGraphWrap").classList.toggle("hidden", !isGraph);
    document.getElementById("treeListWrap").classList.toggle("hidden", isGraph);
    document.getElementById("graphZoomBar").classList.toggle("hidden", !isGraph);
  }

  function getVisibleTreeIds() {
    const q = state.treeSearch.trim().toLowerCase();
    const base = new Set();
    Object.values(people).forEach((p) => {
      if (state.treeBranch !== "all" && p.branch !== state.treeBranch) return;
      base.add(p.id);
    });
    if (!q) return base;
    const matched = new Set();
    base.forEach((id) => {
      const p = people[id];
      const artTitles = (p.artifactIds || []).map((aid) => artifactsById[aid]?.title || "").join(" ");
      const hay = `${p.name} ${p.nick} ${p.birth} ${p.birthPlace} ${p.death} ${p.deathPlace} ${p.occu} ${p.note} ${(p.badges || []).join(" ")} ${artTitles}`.toLowerCase();
      if (hay.includes(q)) matched.add(id);
    });
    return matched;
  }

  function isDimmed(p) {
    if (state.mayflowerOnly && !p.mayflower) return true;
    if (state.nlOnly && !p.nlConvergence) return true;
    if (state.artifactsOnly && (!p.artifactIds || p.artifactIds.length === 0)) return true;
    return false;
  }

  function computeLayout(visibleIds) {
    const positions = {};
    const genUnits = {};
    let maxRowWidth = 0;

    for (let g = 0; g <= 12; g++) {
      const order = (genOrder[String(g)] || []).filter((id) => visibleIds.has(id));
      if (!order.length) continue;
      const used = new Set();
      const units = [];
      for (const id of order) {
        if (used.has(id)) continue;
        const sp = (spousesOf[id] || []).find((s) => order.includes(s.id) && !used.has(s.id));
        if (sp) {
          used.add(id);
          used.add(sp.id);
          units.push([id, sp.id]);
        } else {
          used.add(id);
          units.push([id]);
        }
      }
      genUnits[g] = units;
      let w = 0;
      units.forEach((u, idx) => {
        w += u.length === 2 ? CARD_W * 2 + COUPLE_GAP : CARD_W;
        if (idx < units.length - 1) w += GROUP_GAP;
      });
      if (w > maxRowWidth) maxRowWidth = w;
    }

    const canvasCenter = Math.max(maxRowWidth / 2 + 160, 560);
    let visualRow = 0;
    const rowMeta = [];

    for (let g = 0; g <= 12; g++) {
      const units = genUnits[g];
      if (!units || !units.length) continue;
      let rowW = 0;
      units.forEach((u, idx) => {
        rowW += u.length === 2 ? CARD_W * 2 + COUPLE_GAP : CARD_W;
        if (idx < units.length - 1) rowW += GROUP_GAP;
      });
      let x = canvasCenter - rowW / 2;
      const y = 44 + visualRow * ROW_H;
      rowMeta.push({ gen: g, y, visualRow });
      units.forEach((u, idx) => {
        if (u.length === 2) {
          positions[u[0]] = { x, y };
          positions[u[1]] = { x: x + CARD_W + COUPLE_GAP, y };
          x += CARD_W * 2 + COUPLE_GAP;
        } else {
          positions[u[0]] = { x, y };
          x += CARD_W;
        }
        if (idx < units.length - 1) x += GROUP_GAP;
      });
      visualRow++;
    }

    return { positions, rowMeta, width: canvasCenter * 2, height: 100 + visualRow * ROW_H };
  }

  function renderTree() {
    const visibleIds = getVisibleTreeIds();
    if (state.treeMode === "graph") {
      renderTreeGraph(visibleIds);
    } else {
      renderTreeList(visibleIds);
    }
  }

  function renderTreeGraph(visibleIds) {
    currentLayout = computeLayout(visibleIds);
    const { positions, rowMeta, width } = currentLayout;

    const bands = document.getElementById("treeBands");
    const edges = document.getElementById("treeEdges");
    const nodes = document.getElementById("treeNodes");
    bands.innerHTML = "";
    edges.innerHTML = "";
    nodes.innerHTML = "";

    const NS = "http://www.w3.org/2000/svg";
    const el = (tag, attrs = {}) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };

    if (visibleIds.size === 0) {
      const txt = el("text", { x: 260, y: 120, fill: "#5A5147", "font-size": "18", "font-weight": "600" });
      txt.textContent = "No ancestors match your search. Click ✕ to clear search.";
      nodes.appendChild(txt);
      return;
    }

    // Generation bands
    rowMeta.forEach((r, idx) => {
      if (idx % 2 === 1) {
        bands.appendChild(
          el("rect", {
            x: 0,
            y: r.y - 26,
            width,
            height: ROW_H,
            fill: "#EFE8DC",
            opacity: "0.45",
          })
        );
      }
      const lbl = el("text", {
        x: 24,
        y: r.y - 8,
        fill: "#6F6458",
        "font-size": "13",
        "font-weight": "700",
        "font-family": "Inter, sans-serif",
      });
      lbl.textContent = genLabels[String(r.gen)] || `Generation ${r.gen}`;
      bands.appendChild(lbl);
    });

    // Family edges
    families.forEach((f) => {
      const hp = f.husb && positions[f.husb];
      const wp = f.wife && positions[f.wife];
      if (!hp && !wp) return;

      const husbObj = f.husb ? people[f.husb] : null;
      const wifeObj = f.wife ? people[f.wife] : null;
      const bothDim = (husbObj ? isDimmed(husbObj) : true) && (wifeObj ? isDimmed(wifeObj) : true);
      const highlightGold =
        (state.mayflowerOnly && ((husbObj && husbObj.mayflower) || (wifeObj && wifeObj.mayflower))) ||
        (state.nlOnly && ((husbObj && husbObj.nlConvergence) || (wifeObj && wifeObj.nlConvergence)));

      let anchorX, anchorY;
      if (hp && wp) {
        const y = hp.y + CARD_H / 2;
        const x1 = Math.min(hp.x, wp.x) + CARD_W;
        const x2 = Math.max(hp.x, wp.x);
        edges.appendChild(
          el("line", {
            x1,
            y1: y,
            x2,
            y2: y,
            stroke: highlightGold ? "#B45309" : "#9E8F7B",
            "stroke-width": highlightGold ? "3" : "2",
            opacity: bothDim ? "0.18" : "0.9",
          })
        );
        anchorX = (x1 + x2) / 2;
        anchorY = y;
      } else {
        const p = hp || wp;
        anchorX = p.x + CARD_W / 2;
        anchorY = p.y;
      }

      f.chil.forEach((cid) => {
        const cp = positions[cid];
        if (!cp) return;
        const childObj = people[cid];
        const edgeDim = bothDim || isDimmed(childObj);
        const cx = cp.x + CARD_W / 2;
        const cy = cp.y + CARD_H;
        const py = hp && wp ? hp.y : anchorY;
        const midY = (cy + py) / 2;
        const d = `M ${cx} ${cy} C ${cx} ${midY}, ${anchorX} ${midY}, ${anchorX} ${hp && wp ? anchorY : py}`;
        edges.appendChild(
          el("path", {
            d,
            fill: "none",
            stroke: highlightGold && !edgeDim ? "#B45309" : "#A69885",
            "stroke-width": highlightGold && !edgeDim ? "3" : "1.8",
            opacity: edgeDim ? "0.14" : "0.82",
          })
        );
      });
    });

    // Person nodes
    Object.entries(positions).forEach(([id, pos]) => {
      const p = people[id];
      const dimmed = isDimmed(p);
      const isSelected = id === state.selectedPersonId;
      const bColor = branchColor(p.branch);
      const hasArts = p.artifactIds && p.artifactIds.length > 0;

      const g = el("g", {
        class: "node-card",
        transform: `translate(${pos.x}, ${pos.y})`,
        opacity: dimmed ? "0.2" : "1",
      });

      g.appendChild(
        el("rect", {
          class: "card-frame",
          width: CARD_W,
          height: CARD_H,
          rx: 12,
          fill: isSelected ? "#FFF9ED" : "#FFFFFF",
          stroke: isSelected ? "#8C5A2B" : hasArts ? "#D97706" : "#D6C8B4",
          "stroke-width": isSelected ? "3" : hasArts ? "2" : "1.4",
        })
      );

      // Colored branch top bar
      g.appendChild(
        el("rect", {
          x: 0,
          y: 0,
          width: CARD_W,
          height: 7,
          rx: 4,
          fill: bColor,
        })
      );

      // Name
      const nameTxt = el("text", {
        x: 12,
        y: 28,
        fill: "#1F1A16",
        "font-size": "13.5",
        "font-weight": "700",
        "font-family": "Lora, Georgia, serif",
      });
      nameTxt.textContent = truncate(p.name, 24);
      g.appendChild(nameTxt);

      // Years
      const yrTxt = el("text", {
        x: 12,
        y: 46,
        fill: "#5A5147",
        "font-size": "12",
        "font-weight": "600",
        "font-family": "Inter, sans-serif",
      });
      yrTxt.textContent = shortYears(p);
      g.appendChild(yrTxt);

      // Place or Artifact Badge on row 3
      if (hasArts) {
        const firstArt = artifactsById[p.artifactIds[0]];
        g.appendChild(
          el("rect", {
            x: 10,
            y: 56,
            width: CARD_W - 20,
            height: 22,
            rx: 6,
            fill: "#FEF3C7",
            stroke: "#E7C374",
            "stroke-width": "1",
          })
        );
        const artTxt = el("text", {
          x: 16,
          y: 71,
          fill: "#78350F",
          "font-size": "11",
          "font-weight": "700",
          "font-family": "Inter, sans-serif",
        });
        const label = `${firstArt.icon} ${truncate(firstArt.title.split("—")[0].split("(")[0].trim(), 25)}`;
        artTxt.textContent = label;
        g.appendChild(artTxt);
      } else {
        const plTxt = el("text", {
          x: 12,
          y: 68,
          fill: "#7A6F63",
          "font-size": "11.5",
          "font-family": "Inter, sans-serif",
        });
        plTxt.textContent = truncate(p.birthPlace || p.deathPlace || "", 28);
        g.appendChild(plTxt);
      }

      g.addEventListener("click", () => {
        state.selectedPersonId = id;
        renderTreeGraph(visibleIds);
        renderPersonDrawer(id, true);
      });

      nodes.appendChild(g);
    });

    applyTreeTransform();
  }

  function renderTreeList(visibleIds) {
    const host = document.getElementById("treeListContent");
    if (visibleIds.size === 0) {
      host.innerHTML = `<p style="text-align:center;padding:2rem;color:var(--ink-muted)">No ancestors match your search. Click ✕ to clear search.</p>`;
      return;
    }

    let html = "";
    for (let g = 0; g <= 12; g++) {
      const ids = (genOrder[String(g)] || []).filter((id) => visibleIds.has(id) && !isDimmed(people[id]));
      if (!ids.length) continue;
      html += `
        <section>
          <h2 class="gen-group-title">${esc(genLabels[String(g)] || `Generation ${g}`)} <span style="font-size:0.85rem;color:var(--ink-muted);font-weight:500">(${ids.length})</span></h2>
          <div class="list-cards-grid">
            ${ids
              .map((id) => {
                const p = people[id];
                const hasArt = p.artifactIds && p.artifactIds.length > 0;
                const firstArt = hasArt ? artifactsById[p.artifactIds[0]] : null;
                return `
                <button class="list-person-card ${id === state.selectedPersonId ? "selected" : ""}" style="border-left-color:${branchColor(p.branch)}" data-list-person="${id}">
                  <span class="list-person-name">${esc(p.name)}${p.nick ? ` “${esc(p.nick)}”` : ""}</span>
                  <span class="list-person-dates">${shortYears(p)}</span>
                  <span class="list-person-place">${esc(p.birthPlace || p.deathPlace || "")}</span>
                  ${firstArt ? `<span class="pill" style="background:#FEF3C7;border-color:#E7C374;color:#78350F;margin-top:0.25rem">${firstArt.icon} Linked Artifact</span>` : ""}
                </button>`;
              })
              .join("")}
          </div>
        </section>`;
    }

    host.innerHTML = html;
    host.querySelectorAll("[data-list-person]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedPersonId = btn.dataset.listPerson;
        renderTreeList(visibleIds);
        renderPersonDrawer(state.selectedPersonId, true);
      });
    });
  }

  function applyTreeTransform() {
    const vp = document.getElementById("treeViewport");
    if (vp) vp.setAttribute("transform", `translate(${state.tx}, ${state.ty}) scale(${state.zoom})`);
    const zl = document.getElementById("zoomLabel");
    if (zl) zl.textContent = `${Math.round(state.zoom * 100)}%`;
  }

  function zoomBy(factor) {
    const svg = document.getElementById("treeSvg");
    const rect = svg.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const nextZoom = Math.max(0.2, Math.min(2.2, state.zoom * factor));
    const ratio = nextZoom / state.zoom;
    state.tx = cx - (cx - state.tx) * ratio;
    state.ty = cy - (cy - state.ty) * ratio;
    state.zoom = nextZoom;
    applyTreeTransform();
  }

  function fitTreeToView() {
    if (!currentLayout) return;
    const svg = document.getElementById("treeSvg");
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scaleX = (rect.width - 40) / currentLayout.width;
    const scaleY = (rect.height - 60) / currentLayout.height;
    state.zoom = Math.max(0.24, Math.min(0.95, Math.min(scaleX, scaleY)));
    state.tx = (rect.width - currentLayout.width * state.zoom) / 2;
    state.ty = 18;
    applyTreeTransform();
  }

  function centerOnPerson(personId) {
    if (!currentLayout || !currentLayout.positions[personId]) {
      fitTreeToView();
      return;
    }
    const svg = document.getElementById("treeSvg");
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pos = currentLayout.positions[personId];
    state.zoom = Math.max(state.zoom, 0.85);
    state.tx = rect.width / 2 - (pos.x + CARD_W / 2) * state.zoom;
    state.ty = rect.height / 2 - (pos.y + CARD_H / 2) * state.zoom;
    applyTreeTransform();
  }

  function renderPersonDrawer(id, openMobile) {
    const p = people[id];
    if (!p) return;
    const drawer = document.getElementById("personDrawer");
    if (openMobile) drawer.classList.add("open-mobile");

    const bInfo = branches[p.branch] || branches.all;
    const pInfo = parentsOf[id];
    const spList = spousesOf[id] || [];
    const chList = childrenOf[id] || [];
    const linkedArts = (p.artifactIds || []).map((aid) => artifactsById[aid]).filter(Boolean);

    const vitals = [];
    if (p.birth || p.birthPlace) vitals.push(`<div class="vital-row"><strong>Born:</strong> ${esc([p.birth, p.birthPlace].filter(Boolean).join(" · "))}</div>`);
    if (p.immi || p.immiPlace) vitals.push(`<div class="vital-row"><strong>Immigrated:</strong> ${esc([p.immi, p.immiPlace].filter(Boolean).join(" · "))}</div>`);
    if (p.death || p.deathPlace) vitals.push(`<div class="vital-row"><strong>Died:</strong> ${esc([p.death, p.deathPlace].filter(Boolean).join(" · "))}</div>`);
    if (p.burial) vitals.push(`<div class="vital-row"><strong>Buried:</strong> ${esc(p.burial)}</div>`);
    if (p.occu) vitals.push(`<div class="vital-row"><strong>Occupation:</strong> ${esc(p.occu)}</div>`);

    const artHTML = linkedArts.length
      ? `
      <div>
        <div class="drawer-section-label">Surviving Artifacts &amp; Stories (${linkedArts.length})</div>
        ${linkedArts
          .map(
            (a) => `
          <div class="drawer-artifact-box" style="margin-bottom:0.65rem">
            <h4>${a.icon} ${esc(a.title)}</h4>
            <p>${esc(a.whySpecial)}</p>
            ${a.links
              .map(
                (l) => `
              <a class="ext-link-btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
                <span>${esc(l.label)}</span><span aria-hidden="true">↗</span>
              </a>`
              )
              .join("")}
            <button class="link-btn" data-open-artifact="${a.id}">Read full artifact story →</button>
          </div>`
          )
          .join("")}
      </div>`
      : "";

    const relButton = (targetId, subLabel) => {
      const tp = people[targetId];
      if (!tp) return "";
      return `
        <button class="rel-nav-btn" data-walk-person="${targetId}">
          <span>
            <strong style="display:block;font-family:Lora,Georgia,serif">${esc(tp.name)}</strong>
            <span style="font-size:0.82rem;color:var(--ink-muted)">${esc(subLabel)} · ${shortYears(tp)}</span>
          </span>
          <span aria-hidden="true" style="font-weight:700;color:var(--accent-dark)">→</span>
        </button>`;
    };

    const parentsHTML =
      pInfo && pInfo.parents.length
        ? `<div><div class="drawer-section-label">Parents (Walk Earlier ↑)</div>${pInfo.parents.map((pid) => relButton(pid, people[pid]?.sex === "M" ? "Father" : "Mother")).join("")}</div>`
        : "";

    const spousesHTML = spList.length
      ? `<div><div class="drawer-section-label">Spouse</div>${spList
          .map((s) => relButton(s.id, s.fam.marr ? `Married ${s.fam.marr}` : "Spouse"))
          .join("")}</div>`
      : "";

    const childrenHTML = chList.length
      ? `<div><div class="drawer-section-label">Children in Tree (Walk Forward ↓)</div>${chList.map((cid) => relButton(cid, "Child")).join("")}</div>`
      : "";

    const srcHTML =
      p.sources && p.sources.length
        ? `<details><summary style="cursor:pointer;font-weight:700;font-size:0.88rem;color:var(--ink-muted)">Verified Historical Sources (${p.sources.length})</summary><div style="margin-top:0.5rem">${p.sources
            .map((sid) => {
              const s = sources[sid];
              return s ? `<div class="source-item"><strong>${esc(s.title)}</strong><br/><span>${esc(s.pub)}</span></div>` : "";
            })
            .join("")}</div></details>`
        : "";

    document.getElementById("personDrawerBody").innerHTML = `
      <div>
        <span class="pill" style="background:${bInfo.bg};border-color:${bInfo.color};color:${bInfo.color}">
          <span class="swatch" style="background:${bInfo.color}"></span>${esc(bInfo.short)}
        </span>
      </div>
      <h2 class="drawer-name">${esc(p.name)}</h2>
      ${p.nick ? `<div class="drawer-nick">Also known as “${esc(p.nick)}”</div>` : ""}
      ${p.relations && p.relations.length ? `<div class="drawer-rel-banner">${esc(p.relations.join(" · "))}</div>` : ""}
      ${vitals.length ? `<div class="vital-box">${vitals.join("")}</div>` : ""}
      ${p.note ? `<div><div class="drawer-section-label">Biography &amp; Notes</div><p style="margin:0;font-size:0.95rem">${esc(p.note)}</p></div>` : ""}
      ${artHTML}
      ${parentsHTML}
      ${spousesHTML}
      ${childrenHTML}
      ${srcHTML}
    `;

    // Wire drawer clicks
    document.querySelectorAll("[data-walk-person]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextId = btn.dataset.walkPerson;
        state.selectedPersonId = nextId;
        if (state.treeBranch !== "all" && people[nextId]?.branch !== state.treeBranch) {
          state.treeBranch = "all";
          updateTreeFilterUI();
        }
        renderTree();
        renderPersonDrawer(nextId, true);
        if (state.treeMode === "graph") centerOnPerson(nextId);
      });
    });

    document.querySelectorAll("[data-open-artifact]").forEach((btn) => {
      btn.addEventListener("click", () => {
        drawer.classList.remove("open-mobile");
        goToPage("artifacts", { artifactId: btn.dataset.openArtifact });
      });
    });
  }

  // =========================================================================
  // PAGE 3: INTERACTIVE MIGRATION MAP (LEAFLET + GUIDED TOUR)
  // =========================================================================
  function ensureMapInitialized() {
    if (mapInitialized) return;
    if (typeof L === "undefined") {
      const host = document.getElementById("migrationMap");
      if (host) {
        host.innerHTML = `<div style="display:grid;place-items:center;height:100%;padding:2rem;text-align:center;background:var(--surface-soft);color:var(--ink-muted)"><div><h3 style="margin-bottom:0.5rem">Interactive Map Requires an Internet Connection</h3><p style="max-width:420px;margin:0 auto">Map tiles load from the web, but you can still use the <strong>Guided Tour</strong> buttons above and the full <strong>Journey Stops</strong> list right here!</p></div></div>`;
      }
      mapInitialized = true;
      bindTourButtons();
      return;
    }
    leafletMap = L.map("migrationMap", {
      center: [46, -42],
      zoom: 3,
      minZoom: 2,
      maxZoom: 12,
      scrollWheelZoom: true,
    });
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}", {
      attribution: "Tiles &copy; Esri &mdash; National Geographic, Esri, DeLorme, NAVTEQ, UNEP-WCMC, USGS, NASA, ESA, METI, NRCAN, GEBCO, NOAA, iPC",
      maxZoom: 12,
    }).addTo(leafletMap);
    mapLayerGroup = L.layerGroup().addTo(leafletMap);
    mapInitialized = true;
    bindTourButtons();
  }

  function bindTourButtons() {
    // Tour buttons
    document.getElementById("tourPrevBtn").addEventListener("click", () => {
      stopTourPlayback();
      const stops = getActiveTourStops();
      if (!stops.length) return;
      state.tourIndex = state.tourIndex <= 0 ? stops.length - 1 : state.tourIndex - 1;
      focusTourStop(state.tourIndex);
    });
    document.getElementById("tourNextBtn").addEventListener("click", () => {
      stopTourPlayback();
      const stops = getActiveTourStops();
      if (!stops.length) return;
      state.tourIndex = (state.tourIndex + 1) % stops.length;
      focusTourStop(state.tourIndex);
    });
    document.getElementById("tourPlayBtn").addEventListener("click", toggleTourPlayback);
    document.getElementById("tourFitBtn").addEventListener("click", () => {
      stopTourPlayback();
      state.tourIndex = -1;
      renderMapRoutes();
      fitMapToActiveJourneys();
    });
  }

  function getActiveJourneys() {
    if (state.mapJourneyId === "all") return journeys;
    return journeys.filter((j) => j.id === state.mapJourneyId);
  }

  function getActiveTourStops() {
    const out = [];
    getActiveJourneys().forEach((j) => {
      j.stops.forEach((s, idx) => {
        out.push({ ...s, journey: j, stopNum: idx + 1, totalInJourney: j.stops.length });
      });
    });
    return out;
  }

  function renderMapControls() {
    const host = document.getElementById("mapJourneyPills");
    const items = [
      { id: "all", label: "All 5 Family Journeys", color: "#8C5A2B" },
      ...journeys.map((j) => ({ id: j.id, label: `${j.shortName} (${j.years})`, color: j.color })),
    ];
    host.innerHTML = items
      .map(
        (it) => `
      <button class="filter-pill ${state.mapJourneyId === it.id ? "active" : ""}" data-journey="${it.id}">
        <span class="swatch" style="background:${it.color}"></span>${esc(it.label)}
      </button>`
      )
      .join("");

    host.querySelectorAll("[data-journey]").forEach((btn) => {
      btn.addEventListener("click", () => {
        stopTourPlayback();
        state.mapJourneyId = btn.dataset.journey;
        state.tourIndex = state.mapJourneyId === "all" ? -1 : 0;
        renderMapControls();
        renderMapRoutes();
        if (state.tourIndex >= 0) {
          focusTourStop(0);
        } else {
          fitMapToActiveJourneys();
        }
      });
    });
  }

  function renderMapRoutes() {
    const active = getActiveJourneys();
    const allStops = getActiveTourStops();

    // Update itinerary heading & list
    const heading = document.getElementById("itineraryHeading");
    heading.textContent =
      active.length === 1 ? `${active[0].shortName} (${active[0].stops.length} Stops)` : `All Journey Stops (${allStops.length})`;

    const listEl = document.getElementById("itineraryList");
    listEl.innerHTML = allStops
      .map(
        (st, idx) => `
      <li class="itinerary-item ${idx === state.tourIndex ? "active" : ""}" data-stop-idx="${idx}">
        <div class="itinerary-top">
          <span class="stop-num-dot" style="background:${st.journey.color}">${st.stopNum}</span>
          <span>${esc(st.name)}</span>
        </div>
        <div class="itinerary-year">${esc(st.journey.shortName)} · ${esc(st.year)}</div>
        <p class="itinerary-desc">${esc(st.desc)}</p>
      </li>`
      )
      .join("");

    listEl.querySelectorAll("[data-stop-idx]").forEach((li) => {
      li.addEventListener("click", () => {
        stopTourPlayback();
        focusTourStop(Number(li.dataset.stopIdx));
      });
    });

    // Update tour bar default if no active stop
    if (state.tourIndex < 0) {
      document.getElementById("tourBadge").textContent = active.length === 1 ? active[0].years : "All 5 Journeys · 1620–2017";
      document.getElementById("tourStopTitle").textContent =
        active.length === 1 ? active[0].name : "Viewing All Five Ancestral Journeys Together";
      document.getElementById("tourStopDesc").textContent =
        active.length === 1
          ? active[0].summary
          : "Click any single family pill above or press 'Next Stop ▶' to take a guided fly-over tour of your ancestors' voyages across the Atlantic and North America.";
      document.getElementById("tourStopPeople").innerHTML = "";
    }

    if (!mapLayerGroup) return;
    mapLayerGroup.clearLayers();

    // Draw curved migration arcs
    active.forEach((j) => {
      for (let i = 0; i < j.stops.length - 1; i++) {
        const a = j.stops[i];
        const b = j.stops[i + 1];
        const arc = makeCurvedArc([a.lat, a.lng], [b.lat, b.lng]);
        L.polyline(arc, {
          color: j.color,
          weight: active.length === 1 ? 4 : 3,
          opacity: 0.82,
          dashArray: i === 0 && Math.abs(a.lng - b.lng) > 25 ? "8 6" : null,
        }).addTo(mapLayerGroup);
      }
    });

    // Draw numbered stop markers
    allStops.forEach((st, idx) => {
      const isActive = idx === state.tourIndex;
      const icon = L.divIcon({
        className: "",
        html: `<div class="custom-pin ${isActive ? "active-pin" : ""}" style="background:${st.journey.color}">${st.stopNum}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      const marker = L.marker([st.lat, st.lng], { icon, zIndexOffset: isActive ? 500 : 100 }).addTo(mapLayerGroup);
      marker.bindTooltip(`<strong>${esc(st.name)}</strong><br/>${esc(st.year)}`, { direction: "top", offset: [0, -14] });
      marker.on("click", () => {
        stopTourPlayback();
        focusTourStop(idx);
      });
    });
  }

  function focusTourStop(idx) {
    const stops = getActiveTourStops();
    if (!stops[idx]) return;
    state.tourIndex = idx;
    const st = stops[idx];

    document.getElementById("tourBadge").textContent = `${st.journey.shortName} · Stop ${st.stopNum} of ${st.totalInJourney} · ${st.year}`;
    document.getElementById("tourStopTitle").textContent = st.name;
    document.getElementById("tourStopDesc").textContent = st.desc;

    const peopleHost = document.getElementById("tourStopPeople");
    peopleHost.innerHTML = (st.people || [])
      .filter((pid) => people[pid])
      .map(
        (pid) => `
      <button class="person-pill" data-jump-person="${pid}">🌳 ${esc(people[pid].name)}</button>`
      )
      .join("");

    renderMapRoutes();

    if (leafletMap) {
      leafletMap.flyTo([st.lat, st.lng], 6, { duration: 1.1 });
    }

    const activeItem = document.querySelector(`.itinerary-item[data-stop-idx="${idx}"]`);
    if (activeItem) activeItem.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function fitMapToActiveJourneys() {
    if (!leafletMap) return;
    const stops = getActiveTourStops();
    if (!stops.length) return;
    const bounds = L.latLngBounds(stops.map((s) => [s.lat, s.lng]));
    leafletMap.fitBounds(bounds, { padding: [45, 45], maxZoom: 6 });
  }

  function toggleTourPlayback() {
    if (state.tourTimer) {
      stopTourPlayback();
      return;
    }
    const stops = getActiveTourStops();
    if (!stops.length) return;
    document.getElementById("tourPlayBtn").textContent = "⏸ Pause Tour";
    state.tourIndex = state.tourIndex < 0 ? 0 : (state.tourIndex + 1) % stops.length;
    focusTourStop(state.tourIndex);
    state.tourTimer = setInterval(() => {
      const list = getActiveTourStops();
      state.tourIndex = (state.tourIndex + 1) % list.length;
      focusTourStop(state.tourIndex);
    }, 4800);
  }

  function stopTourPlayback() {
    if (state.tourTimer) {
      clearInterval(state.tourTimer);
      state.tourTimer = null;
    }
    const btn = document.getElementById("tourPlayBtn");
    if (btn) btn.textContent = "▶ Auto-Play";
  }

  // =========================================================================
  // PAGE 4: ARTIFACTS & STORIES GALLERY
  // =========================================================================
  function renderArtifactCardHTML(a, compact = false) {
    const bColor = branchColor(a.branch);
    const bLabel = (branches[a.branch] || branches.all).short;
    const linksHTML = a.links.length
      ? `<div class="artifact-links">${a.links
          .map(
            (l) => `
          <a class="ext-link-btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
            <span>${esc(l.label)}</span>
            <span aria-hidden="true">↗</span>
          </a>`
          )
          .join("")}</div>`
      : "";

    const ancestorPills = (a.personIds || [])
      .filter((pid) => people[pid])
      .slice(0, compact ? 2 : 8)
      .map((pid) => `<button class="person-pill" data-jump-person="${pid}">🌳 ${esc(people[pid].name)}</button>`)
      .join("");

    return `
      <article class="artifact-card" id="${esc(a.id)}">
        <div class="artifact-card-head" style="border-left-color:${bColor}">
          <div class="artifact-meta-row">
            <span class="pill">${a.icon} ${esc(a.category)}</span>
            <span class="pill">${esc(a.era)}</span>
            <span class="pill" style="color:${bColor};border-color:${bColor}">${esc(bLabel)}</span>
          </div>
          <h3 class="artifact-title">${esc(a.title)}</h3>
          <p class="artifact-loc">📍 ${esc(a.location)}</p>
        </div>
        <div class="artifact-body">
          <p class="artifact-summary">${esc(a.summary)}</p>
          ${!compact ? `<div class="why-box"><strong>Why this is special:</strong> ${esc(a.whySpecial)}</div>` : ""}
          ${compact ? `<button class="link-btn" data-open-artifact-home="${a.id}">View photos, links &amp; full story →</button>` : linksHTML}
          <div class="artifact-ancestors">
            <div class="artifact-ancestors-label">Connected Ancestors in Family Tree</div>
            <div class="person-pill-list">${ancestorPills}</div>
          </div>
        </div>
      </article>`;
  }

  function renderArtifactsPage() {
    const cats = ["all", ...Array.from(new Set(artifacts.map((a) => a.category)))];
    document.getElementById("artifactCategoryFilters").innerHTML = cats
      .map(
        (c) => `
      <button class="filter-pill ${state.artCategory === c ? "active" : ""}" data-art-cat="${esc(c)}">
        ${c === "all" ? "All Types" : esc(c)}
      </button>`
      )
      .join("");

    document.getElementById("artifactBranchFilters").innerHTML = Object.entries(branches)
      .map(
        ([k, b]) => `
      <button class="filter-pill ${state.artBranch === k ? "active" : ""}" data-art-branch="${k}">
        <span class="swatch" style="background:${b.color}"></span>${esc(b.short)}
      </button>`
      )
      .join("");

    const filtered = artifacts.filter((a) => {
      if (state.artCategory !== "all" && a.category !== state.artCategory) return false;
      if (state.artBranch !== "all" && a.branch !== state.artBranch) return false;
      return true;
    });

    document.getElementById("artifactsGrid").innerHTML = filtered.length
      ? filtered.map((a) => renderArtifactCardHTML(a, false)).join("")
      : `<p style="padding:2rem;color:var(--ink-muted)">No artifacts match that combination of filters.</p>`;

    document.querySelectorAll("[data-art-cat]").forEach((b) =>
      b.addEventListener("click", () => {
        state.artCategory = b.dataset.artCat;
        renderArtifactsPage();
      })
    );
    document.querySelectorAll("[data-art-branch]").forEach((b) =>
      b.addEventListener("click", () => {
        state.artBranch = b.dataset.artBranch;
        renderArtifactsPage();
      })
    );
  }

  // =========================================================================
  // PAGE 5: 400-YEAR TIMELINE
  // =========================================================================
  function renderTimelinePage() {
    document.getElementById("timelineBranchFilters").innerHTML = Object.entries(branches)
      .map(
        ([k, b]) => `
      <button class="filter-pill ${state.tlBranch === k ? "active" : ""}" data-tl-branch="${k}">
        <span class="swatch" style="background:${b.color}"></span>${esc(b.short)}
      </button>`
      )
      .join("");

    const items = timeline.filter((t) => state.tlBranch === "all" || t.branch === state.tlBranch || t.branch === "all");

    document.getElementById("timelineList").innerHTML = items
      .map((t) => {
        const color = branchColor(t.branch);
        const peopleBtns = (t.people || [])
          .filter((pid) => people[pid])
          .map((pid) => `<button class="person-pill" data-jump-person="${pid}">🌳 ${esc(people[pid].name)}</button>`)
          .join("");
        const artBtn = t.artifactId
          ? `<button class="person-pill" style="background:#FEF3C7;border-color:#E7C374;color:#78350F" data-open-artifact-tl="${t.artifactId}">🏺 View Linked Artifact</button>`
          : "";
        return `
        <article class="timeline-card" style="--dot-color:${color}">
          <span class="timeline-year">${t.year}</span>
          <h3>${esc(t.title)}</h3>
          <p>${esc(t.text)}</p>
          <div class="timeline-actions">${peopleBtns}${artBtn}</div>
        </article>`;
      })
      .join("");

    document.querySelectorAll("[data-tl-branch]").forEach((b) =>
      b.addEventListener("click", () => {
        state.tlBranch = b.dataset.tlBranch;
        renderTimelinePage();
      })
    );
    document.querySelectorAll("[data-open-artifact-tl]").forEach((b) =>
      b.addEventListener("click", () => goToPage("artifacts", { artifactId: b.dataset.openArtifactTl }))
    );
  }

  // =========================================================================
  // GLOBAL DELEGATED CLICK HANDLERS
  // =========================================================================
  function initGlobalDelegation() {
    document.addEventListener("click", (e) => {
      const nav = e.target.closest("[data-nav]");
      if (nav) {
        e.preventDefault();
        goToPage(nav.dataset.nav);
        return;
      }

      const go = e.target.closest("[data-go]");
      if (go) {
        goToPage(go.dataset.go);
        return;
      }

      const tb = e.target.closest("[data-tree-branch]");
      if (tb) {
        goToPage("tree", { branch: tb.dataset.treeBranch, personId: tb.dataset.treePerson });
        return;
      }

      const mj = e.target.closest("[data-map-journey]");
      if (mj) {
        goToPage("map", { journeyId: mj.dataset.mapJourney });
        return;
      }

      const jp = e.target.closest("[data-jump-person]");
      if (jp) {
        jumpToPerson(jp.dataset.jumpPerson);
        return;
      }

      const ah = e.target.closest("[data-open-artifact-home]");
      if (ah) {
        goToPage("artifacts", { artifactId: ah.dataset.openArtifactHome });
        return;
      }
    });

    window.addEventListener("hashchange", () => {
      const h = (window.location.hash || "#home").replace("#", "");
      if (h !== state.page) goToPage(h);
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        document.getElementById("personDrawer")?.classList.remove("open-mobile");
      }
    });
  }

  // =========================================================================
  // BOOT
  // =========================================================================
  initFontSize();
  renderHome();
  initTreeControls();
  renderArtifactsPage();
  renderTimelinePage();
  initGlobalDelegation();

  const initialHash = (window.location.hash || "#home").replace("#", "");
  goToPage(initialHash || "home");
})();
