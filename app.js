/* ==========================================================================
   Family Archive V2 — Full-Screen Interactive Application
   Living Migration Atlas · Radial Fan Chart · Full-Bleed Map · Dark Lightbox · Timeline · Chronicle
   ========================================================================== */

(function () {
  const DATA = window.FAMILY_DATA;
  if (!DATA) return;

  const { meta, branches, genLabels, genOrder, fanSlots, people, families, sources, artifacts, journeys, timeline, chronicle } = DATA;

  // Quick relationship indexes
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
      pList.forEach((p) => (childrenOf[p] = childrenOf[p] || []).push(c));
    });
  });

  const artifactsById = Object.fromEntries(artifacts.map((a) => [a.id, a]));

  // Application State
  const state = {
    view: "home",
    // Home modes ("atlas" | "panels" | "fan" | "montage")
    homeMode: localStorage.getItem("family_home_mode") || "atlas",
    homeHoverBranch: null,
    homeAnimFrame: null,
    homePaused: false,
    homeElapsed: 0,
    homeStyle: "minimal", // "minimal" | "atlas"
    montageIndex: 0,
    montageTimer: null,
    // Tree state
    treeMode: "fan", // "fan" | "pedigree" | "list"
    treeMaxGen: 13,
    treeBranch: "all",
    treeHighlight: null, // null | "mayflower" | "nl" | "artifacts"
    selectedPersonId: null,
    profileTab: "story",
    zoom: 0.9,
    tx: 0,
    ty: 0,
    // Map state
    mapJourneyId: "all",
    mapStyle: "minimal", // "minimal" | "atlas"
    mapShowArcs: true,
    tourIndex: -1,
    tourTimer: null,
    // Artifacts state
    artView: "gallery", // "gallery" | "index"
    lbIndex: 0,
    lbZoom: 1,
    lbInfoOpen: true,
    // Timeline state
    tlBranch: "all",
    // Command palette
    cmdOpen: false,
    cmdMatches: [],
    cmdSelected: 0,
  };

  let leafletMap = null;
  let tileBaseLayer = null;
  let tileRefLayer = null;
  let mapOverlayGroup = null;
  let mapInitialized = false;
  let homeLeafletMap = null;
  let homeBaseLayer = null;
  let homeRefLayer = null;
  let homeMapInitialized = false;
  let pedLayout = null;
  let fanGeometry = null;

  // =========================================================================
  // HELPERS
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

  function initials(name) {
    const parts = (name || "?").split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function shortYears(p) {
    const b = p.birth ? (p.birth.match(/\d{4}/)?.[0] || "") : "";
    const d = p.death ? (p.death.match(/\d{4}/)?.[0] || "") : (p.id === "I4" ? "present" : "");
    if (!b && !d) return "";
    if (d === "present") return `b. ${b}`;
    return `${b || "?"} – ${d || "?"}`;
  }

  function branchFill(branch, gen) {
    // Muted editorial pastel fills inspired by Tyler Beauchamp's fan chart
    const palettes = {
      hanson:   ["#DDD2BF", "#E5DCCA", "#ECE5D7", "#F1ECE1", "#F5F1E9"],
      albright: ["#C6DAC9", "#D3E3D5", "#DFECE1", "#E9F2EA", "#F1F6F1"],
      parsons:  ["#C4D5E5", "#D2DFEC", "#DFEAf3", "#E9F0F7", "#F1F5FA"],
      tulk:     ["#E3C8C0", "#EAD5CE", "#F1E1DC", "#F5EAE6", "#F8F1EE"],
    };
    const arr = palettes[branch] || palettes.parsons;
    const tier = Math.min(arr.length - 1, Math.floor(gen / 3));
    return arr[tier];
  }

  function branchAccent(branch) {
    return (branches[branch] || branches.all).accent || "#57524A";
  }

  function makeCurvedArc(p1, p2, steps = 30) {
    const [lat1, lng1] = p1;
    const [lat2, lng2] = p2;
    const dist = Math.hypot(lng2 - lng1, lat2 - lat1);
    const lift = Math.min(dist * 0.16, 10.5);
    const ctrlLat = (lat1 + lat2) / 2 + (dist > 8 ? lift : lift * 0.4);
    const ctrlLng = (lng1 + lng2) / 2;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      pts.push([u * u * lat1 + 2 * u * t * ctrlLat + t * t * lat2, u * u * lng1 + 2 * u * t * ctrlLng + t * t * lng2]);
    }
    return pts;
  }

  // =========================================================================
  // ROUTING & CONTEXTUAL CHROME
  // =========================================================================
  function navigate(view, opts = {}) {
    const valid = ["home", "tree", "map", "artifacts", "timeline", "chronicle"];
    if (!valid.includes(view)) view = "home";
    state.view = view;
    stopTourPlayback();
    hideTooltip();

    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
    document.querySelectorAll(".dock-item").forEach((d) => d.classList.toggle("active", d.dataset.nav === view));

    if (window.location.hash !== `#${view}`) {
      history.replaceState(null, "", `#${view}`);
    }

    // Close place sheet when leaving map
    if (view !== "map") {
      document.getElementById("placeSheet").classList.add("hidden");
    }

    // Stop home animation & montage timer when leaving home
    if (view !== "home") {
      stopHomeBackgroundTasks();
    }

    renderContextualChrome();

    if (view === "home") {
      closeProfileSheet();
      activateHomeMode(state.homeMode);
    } else if (view === "tree") {
      if (opts.branch) {
        state.treeBranch = opts.branch;
        state.treeHighlight = null;
      }
      if (opts.highlight) state.treeHighlight = opts.highlight;
      renderContextualChrome();
      renderTreeView();
      if (opts.personId && people[opts.personId]) {
        openProfileSheet(opts.personId, { centerInTree: true });
      } else {
        setTimeout(fitTreeCanvas, 30);
      }
    } else if (view === "map") {
      closeProfileSheet();
      if (opts.journeyId) {
        state.mapJourneyId = opts.journeyId;
        state.tourIndex = 0;
      }
      ensureMapInitialized();
      renderContextualChrome();
      renderMapFeatures();
      setTimeout(() => {
        if (leafletMap) leafletMap.invalidateSize();
        if (opts.journeyId) focusTourStop(0);
        else fitMapBounds();
      }, 60);
    } else if (view === "artifacts") {
      closeProfileSheet();
      renderArtifactsView();
    } else if (view === "timeline") {
      closeProfileSheet();
      renderTimelineView();
    } else if (view === "chronicle") {
      closeProfileSheet();
      renderChronicleView();
      if (opts.chapterId) {
        setTimeout(() => document.getElementById(opts.chapterId)?.scrollIntoView({ behavior: "smooth" }), 50);
      }
    }
  }

  function renderContextualChrome() {
    const tc = document.getElementById("chromeTopCenter");
    const br = document.getElementById("chromeBottomRight");
    tc.classList.add("hidden");
    br.classList.add("hidden");
    tc.innerHTML = "";
    br.innerHTML = "";

    if (state.view === "home") {
      br.classList.remove("hidden");
      br.innerHTML = `
        <div class="glass-pill ctrl-pill" title="Try all 4 Home page designs">
          <button class="ctrl-btn ${state.homeMode === "atlas" ? "active" : ""}" data-home-mode="atlas">Atlas</button>
          <button class="ctrl-btn ${state.homeMode === "panels" ? "active" : ""}" data-home-mode="panels">Panels</button>
          <button class="ctrl-btn ${state.homeMode === "fan" ? "active" : ""}" data-home-mode="fan">Blooming Fan</button>
          <button class="ctrl-btn ${state.homeMode === "montage" ? "active" : ""}" data-home-mode="montage">Montage</button>
        </div>
        ${
          state.homeMode === "atlas"
            ? `<div class="glass-pill ctrl-pill">
                <button class="ctrl-btn ${state.homeStyle === "minimal" ? "active" : ""}" data-home-style="minimal">Minimal</button>
                <button class="ctrl-btn ${state.homeStyle === "atlas" ? "active" : ""}" data-home-style="atlas">Map</button>
                <span class="ctrl-sep"></span>
                <button class="ctrl-btn" id="homeResetViewBtn" title="Reset map view">⊡</button>
              </div>`
            : ""
        }`;
      br.querySelectorAll("[data-home-mode]").forEach((b) =>
        b.addEventListener("click", () => {
          activateHomeMode(b.dataset.homeMode);
        })
      );
      br.querySelectorAll("[data-home-style]").forEach((b) =>
        b.addEventListener("click", () => {
          state.homeStyle = b.dataset.homeStyle;
          applyHomeMapStyle();
          renderContextualChrome();
        })
      );
      document.getElementById("homeResetViewBtn")?.addEventListener("click", fitHomeMapView);
    } else if (state.view === "tree") {
      // Top-center floating filter pills
      tc.classList.remove("hidden");
      tc.innerHTML = `
        <div class="glass-pill ctrl-pill">
          ${Object.entries(branches)
            .map(
              ([k, b]) =>
                `<button class="ctrl-btn ${state.treeBranch === k && !state.treeHighlight ? "active" : ""}" data-tree-branch-filter="${k}">${esc(b.short)}</button>`
            )
            .join("")}
          <span class="ctrl-sep"></span>
          <button class="ctrl-btn ${state.treeHighlight === "mayflower" ? "active" : ""}" data-tree-hl="mayflower">★ Mayflower</button>
          <button class="ctrl-btn ${state.treeHighlight === "nl" ? "active" : ""}" data-tree-hl="nl">NL Ties</button>
          <button class="ctrl-btn ${state.treeHighlight === "artifacts" ? "active" : ""}" data-tree-hl="artifacts">Artifacts</button>
        </div>`;

      // Bottom-right floating tree controls (matching Tyler Beauchamp 00:00!)
      br.classList.remove("hidden");
      br.innerHTML = `
        ${
          state.treeMode === "fan"
            ? `<div class="glass-pill ctrl-pill">
                <button class="ctrl-btn ${state.treeMaxGen === 7 ? "active" : ""}" data-gen-cap="7">7 gen</button>
                <button class="ctrl-btn ${state.treeMaxGen === 10 ? "active" : ""}" data-gen-cap="10">10 gen</button>
                <button class="ctrl-btn ${state.treeMaxGen === 13 ? "active" : ""}" data-gen-cap="13">13 gen</button>
              </div>`
            : ""
        }
        <div class="glass-pill ctrl-pill">
          <button class="ctrl-btn ${state.treeMode === "fan" ? "active" : ""}" data-tree-mode="fan">◔ Fan</button>
          <button class="ctrl-btn ${state.treeMode === "pedigree" ? "active" : ""}" data-tree-mode="pedigree">⑂ Tree</button>
          <button class="ctrl-btn ${state.treeMode === "list" ? "active" : ""}" data-tree-mode="list">☰ Index</button>
        </div>
        ${
          state.treeMode !== "list"
            ? `<div class="glass-pill ctrl-pill">
                <button class="ctrl-btn" id="treeZoomOut" title="Zoom out">−</button>
                <span class="ctrl-val" id="treeZoomVal">${Math.round(state.zoom * 100)}%</span>
                <button class="ctrl-btn" id="treeZoomIn" title="Zoom in">+</button>
                <button class="ctrl-btn" id="treeFitBtn" title="Fit to screen">⊡</button>
              </div>`
            : ""
        }`;

      // Wire tree chrome events
      tc.querySelectorAll("[data-tree-branch-filter]").forEach((b) =>
        b.addEventListener("click", () => {
          state.treeBranch = b.dataset.treeBranchFilter;
          state.treeHighlight = null;
          renderContextualChrome();
          renderTreeView();
        })
      );
      tc.querySelectorAll("[data-tree-hl]").forEach((b) =>
        b.addEventListener("click", () => {
          const hl = b.dataset.treeHl;
          state.treeHighlight = state.treeHighlight === hl ? null : hl;
          if (state.treeHighlight === "mayflower") state.treeBranch = "all";
          renderContextualChrome();
          renderTreeView();
        })
      );
      br.querySelectorAll("[data-gen-cap]").forEach((b) =>
        b.addEventListener("click", () => {
          state.treeMaxGen = Number(b.dataset.genCap);
          renderContextualChrome();
          renderTreeView();
          setTimeout(fitTreeCanvas, 20);
        })
      );
      br.querySelectorAll("[data-tree-mode]").forEach((b) =>
        b.addEventListener("click", () => {
          state.treeMode = b.dataset.treeMode;
          renderContextualChrome();
          renderTreeView();
          if (state.treeMode !== "list") setTimeout(fitTreeCanvas, 30);
        })
      );
      document.getElementById("treeZoomIn")?.addEventListener("click", () => zoomTreeBy(1.22));
      document.getElementById("treeZoomOut")?.addEventListener("click", () => zoomTreeBy(1 / 1.22));
      document.getElementById("treeFitBtn")?.addEventListener("click", fitTreeCanvas);
    } else if (state.view === "map") {
      tc.classList.remove("hidden");
      tc.innerHTML = `
        <div class="glass-pill ctrl-pill">
          <button class="ctrl-btn ${state.mapJourneyId === "all" ? "active" : ""}" data-map-filter="all">All Routes</button>
          ${journeys
            .map(
              (j) =>
                `<button class="ctrl-btn ${state.mapJourneyId === j.id ? "active" : ""}" data-map-filter="${j.id}">
                  <span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${j.color};margin-right:4px"></span>${esc(j.name.split(" ")[0])}
                </button>`
            )
            .join("")}
        </div>`;
      br.classList.remove("hidden");
      br.innerHTML = `
        <div class="glass-pill ctrl-pill">
          <button class="ctrl-btn ${state.mapShowArcs ? "active" : ""}" id="mapToggleArcs">Arcs</button>
          <span class="ctrl-sep"></span>
          <button class="ctrl-btn ${state.mapStyle === "minimal" ? "active" : ""}" data-map-style="minimal">Minimal</button>
          <button class="ctrl-btn ${state.mapStyle === "atlas" ? "active" : ""}" data-map-style="atlas">Atlas</button>
        </div>
        <div class="glass-pill ctrl-pill">
          <button class="ctrl-btn" id="mapZoomOut">−</button>
          <button class="ctrl-btn" id="mapZoomIn">+</button>
          <button class="ctrl-btn" id="mapFitBtn" title="Fit all stops">⊡</button>
        </div>`;

      tc.querySelectorAll("[data-map-filter]").forEach((b) =>
        b.addEventListener("click", () => {
          stopTourPlayback();
          state.mapJourneyId = b.dataset.mapFilter;
          state.tourIndex = state.mapJourneyId === "all" ? -1 : 0;
          renderContextualChrome();
          renderMapFeatures();
          if (state.tourIndex >= 0) focusTourStop(0);
          else {
            document.getElementById("placeSheet").classList.add("hidden");
            fitMapBounds();
          }
        })
      );
      document.getElementById("mapToggleArcs")?.addEventListener("click", () => {
        state.mapShowArcs = !state.mapShowArcs;
        renderContextualChrome();
        renderMapFeatures();
      });
      br.querySelectorAll("[data-map-style]").forEach((b) =>
        b.addEventListener("click", () => {
          state.mapStyle = b.dataset.mapStyle;
          applyMapStyle();
          renderContextualChrome();
        })
      );
      document.getElementById("mapZoomIn")?.addEventListener("click", () => leafletMap?.zoomIn());
      document.getElementById("mapZoomOut")?.addEventListener("click", () => leafletMap?.zoomOut());
      document.getElementById("mapFitBtn")?.addEventListener("click", () => {
        stopTourPlayback();
        fitMapBounds();
      });
    } else if (state.view === "artifacts") {
      tc.classList.remove("hidden");
      tc.innerHTML = `
        <div class="glass-pill ctrl-pill">
          <button class="ctrl-btn ${state.artView === "gallery" ? "active" : ""}" data-art-mode="gallery">Gallery</button>
          <button class="ctrl-btn ${state.artView === "index" ? "active" : ""}" data-art-mode="index">Index</button>
        </div>`;
      tc.querySelectorAll("[data-art-mode]").forEach((b) =>
        b.addEventListener("click", () => {
          state.artView = b.dataset.artMode;
          renderContextualChrome();
          renderArtifactsView();
        })
      );
    } else if (state.view === "timeline") {
      tc.classList.remove("hidden");
      tc.innerHTML = `
        <div class="glass-pill ctrl-pill">
          ${Object.entries(branches)
            .map(
              ([k, b]) => `<button class="ctrl-btn ${state.tlBranch === k ? "active" : ""}" data-tl-f="${k}">${esc(b.short)}</button>`
            )
            .join("")}
        </div>`;
      tc.querySelectorAll("[data-tl-f]").forEach((b) =>
        b.addEventListener("click", () => {
          state.tlBranch = b.dataset.tlF;
          renderContextualChrome();
          renderTimelineView();
        })
      );
    } else if (state.view === "chronicle") {
      tc.classList.remove("hidden");
      tc.innerHTML = `
        <div class="glass-pill ctrl-pill">
          ${chronicle
            .map(
              (ch, i) => `<button class="ctrl-btn" data-jump-ch="${ch.id}">${ch.number.replace("Chapter ", "")}. ${esc(ch.subtitle.split(",")[0].replace("The ", ""))}</button>`
            )
            .join("")}
        </div>`;
      tc.querySelectorAll("[data-jump-ch]").forEach((b) =>
        b.addEventListener("click", () => {
          document.getElementById(b.dataset.jumpCh)?.scrollIntoView({ behavior: "smooth" });
        })
      );
    }
  }

  // =========================================================================
  // VIEW 1: HOME MODE CONTROLLER (ATLAS · PANELS · BLOOMING FAN · MONTAGE)
  // =========================================================================
  function stopHomeBackgroundTasks() {
    if (state.homeAnimFrame) {
      cancelAnimationFrame(state.homeAnimFrame);
      state.homeAnimFrame = null;
    }
    if (state.montageTimer) {
      clearInterval(state.montageTimer);
      state.montageTimer = null;
    }
  }

  function activateHomeMode(mode) {
    const valid = ["atlas", "panels", "fan", "montage"];
    if (!valid.includes(mode)) mode = "atlas";
    state.homeMode = mode;
    localStorage.setItem("family_home_mode", mode);
    stopHomeBackgroundTasks();

    document.querySelectorAll(".home-mode").forEach((el) => {
      el.classList.toggle("active", el.id === `homeMode-${mode}`);
    });
    renderContextualChrome();

    if (mode === "atlas") {
      startHomeAtlas();
    } else if (mode === "panels") {
      renderHomePanels();
    } else if (mode === "fan") {
      renderHomeBloomingFan();
    } else if (mode === "montage") {
      startHomeMontage();
    }
  }

  // MODE B: Expanding 4-Grandparent Exhibition Panels
  function renderHomePanels() {
    const host = document.getElementById("homePanelsGrid");
    if (!host) return;
    const panels = [
      {
        id: "I1",
        role: "Paternal Grandfather",
        branch: "hanson",
        journey: "norway",
        chapter: "ch-hanson",
        image: "media/places/rogaland.jpg",
        origin: "Rogaland & Telemark, Norway → Iowa",
        blurb: "U.S. Navy veteran and Worth County Treasurer. Traces back to Lensmann Osmund Gudmundsen Stokka (c. 1658) and the 1471 medieval timber loft Risvolloftet in Telemark.",
      },
      {
        id: "I2",
        role: "Paternal Grandmother",
        branch: "albright",
        journey: "brethren",
        chapter: "ch-albright",
        image: "media/places/hagerstown-pa.jpg",
        origin: "Germany & PA/MD Brethren Valley → Polo, IL",
        blurb: "Registered Nurse born in Polo, Illinois. Both her Albright/Brumbaugh (Ship Nancy, 1750) and Horton/Myers lines trace to the exact same Hagerstown–Pennsylvania Brethren valley.",
      },
      {
        id: "I3",
        role: "Maternal Grandfather",
        branch: "parsons",
        journey: "mayflower",
        chapter: "ch-parsons",
        image: "media/artifacts/mayflower.jpg",
        origin: "Mayflower (1620) & Grayson County, VA → WA",
        blurb: "U.S. Air Force airman born in Cloverland, Washington. Carries a verified DOUBLE descent from Elder William Brewster, museum-woven Sherman coverlets, and an 1820s Virginia brick house.",
      },
      {
        id: "I4",
        role: "Maternal Grandmother",
        branch: "tulk",
        journey: "newfoundland",
        chapter: "ch-tulk",
        image: "media/places/bonavista.jpg",
        origin: "Dorset, England → Bonavista Bay, NL",
        blurb: "Born in Newtown, Bonavista Bay to second cousins George Tulk and Clara Davis. Traces through interwoven outport families to Dorset ship's mates and triple descent on Pinchard's Island.",
      },
    ];

    host.innerHTML = panels
      .map((item) => {
        const p = people[item.id];
        const avatar = p.portrait ? `<img src="${esc(p.portrait)}" alt="${esc(p.name)}" />` : `<span>${initials(p.name)}</span>`;
        return `
        <article class="gp-panel" data-panel-branch="${item.branch}" data-panel-person="${item.id}">
          <div class="gp-panel-bg" style="background-image:url('${esc(item.image)}')"></div>
          <div class="gp-panel-scrim"></div>
          <div class="gp-panel-content">
            <div class="gp-panel-avatar">${avatar}</div>
            <div class="gp-panel-role">${esc(item.role)}</div>
            <h2 class="gp-panel-name">${esc(shortFanName(p, 24))}</h2>
            <div class="gp-panel-years">${esc(shortYears(p))}</div>
            <div class="gp-panel-origin">
              <span class="swatch-dot" style="background:${branchAccent(item.branch)}"></span>
              <span>${esc(item.origin)}</span>
            </div>
            <div class="gp-panel-details">
              <p class="gp-panel-blurb">${esc(item.blurb)}</p>
              <div class="gp-panel-actions">
                <button class="btn-white-pill" data-panel-tree="${item.branch}" data-panel-pid="${item.id}">Explore Tree →</button>
                <button class="btn-translucent-pill" data-go-map-journey="${item.journey}">Trace Route</button>
                <button class="btn-translucent-pill" data-panel-chapter="${item.chapter}">Read Chapter</button>
              </div>
            </div>
          </div>
        </article>`;
      })
      .join("");

    host.querySelectorAll("[data-panel-tree]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        navigate("tree", { branch: btn.dataset.panelTree, personId: btn.dataset.panelPid });
      })
    );
    host.querySelectorAll("[data-panel-chapter]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        navigate("chronicle", { chapterId: btn.dataset.panelChapter });
      })
    );
    host.querySelectorAll(".gp-panel").forEach((card) =>
      card.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        navigate("tree", { branch: card.dataset.panelBranch, personId: card.dataset.panelPerson });
      })
    );
  }

  // MODE C: Blooming 13-Generation Radial Fan Chart
  function renderHomeBloomingFan() {
    const svg = document.getElementById("homeFanSvg");
    if (!svg) return;
    svg.innerHTML = "";

    const NS = "http://www.w3.org/2000/svg";
    const el = (tag, attrs = {}) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };

    const cx = 700, cy = 760;
    const totalSpanDeg = 196, startDeg = -98, quadSpan = totalSpanDeg / 4;
    const ringWidths = [68, 56, 52, 50, 48, 46, 44, 42, 40, 40, 38, 38, 38];
    const radii = [56];
    for (let g = 0; g < 13; g++) radii.push(radii[g] + ringWidths[g]);

    function polar(r, deg) {
      const rad = ((deg - 90) * Math.PI) / 180;
      return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
    }
    function wedgePath(r1, r2, a1, a2) {
      const [x1, y1] = polar(r1, a1), [x2, y2] = polar(r2, a1);
      const [x3, y3] = polar(r2, a2), [x4, y4] = polar(r1, a2);
      const large = a2 - a1 > 180 ? 1 : 0;
      return `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)} A ${r2} ${r2} 0 ${large} 1 ${x3.toFixed(1)} ${y3.toFixed(1)} L ${x4.toFixed(1)} ${y4.toFixed(1)} A ${r1} ${r1} 0 ${large} 0 ${x1.toFixed(1)} ${y1.toFixed(1)} Z`;
    }

    // Balanced subtree weights (same algorithm as Tree Fan Chart!)
    const slotMap = new Map();
    fanSlots.forEach((s) => slotMap.set(`${s.quad}:${s.gen}:${s.idx}`, s));
    const wCache = new Map();
    function getW(q, g, i) {
      const k = `${q}:${g}:${i}`;
      if (wCache.has(k)) return wCache.get(k);
      if (!slotMap.has(k)) return 0;
      const sum = getW(q, g + 1, i * 2) + getW(q, g + 1, i * 2 + 1);
      const w = sum === 0 ? 1 : sum;
      wCache.set(k, w);
      return w;
    }

    const byGen = Array.from({ length: 13 }, () => []);
    function walkAngles(q, g, i, a1, a2) {
      const s = slotMap.get(`${q}:${g}:${i}`);
      if (!s) return;
      byGen[g].push({ s, a1, a2 });
      const hasL = slotMap.has(`${q}:${g + 1}:${i * 2}`);
      const hasR = slotMap.has(`${q}:${g + 1}:${i * 2 + 1}`);
      if (hasL && hasR) {
        const wL = getW(q, g + 1, i * 2), wR = getW(q, g + 1, i * 2 + 1);
        const frac = g === 0 ? 0.5 : (wL / (wL + wR)) * 0.8 + 0.1;
        const mid = a1 + (a2 - a1) * frac;
        walkAngles(q, g + 1, i * 2, a1, mid);
        walkAngles(q, g + 1, i * 2 + 1, mid, a2);
      } else if (hasL) walkAngles(q, g + 1, i * 2, a1, a2);
      else if (hasR) walkAngles(q, g + 1, i * 2 + 1, a1, a2);
    }
    for (let q = 0; q < 4; q++) walkAngles(q, 0, 0, startDeg + q * quadSpan, startDeg + (q + 1) * quadSpan);

    // Center hub
    svg.appendChild(el("circle", { cx, cy, r: 48, fill: "#FFFFFF", stroke: "rgba(28,26,23,0.12)", "stroke-width": "1.2" }));
    const ht = el("text", { x: cx, y: cy - 2, "text-anchor": "middle", fill: "#1C1A17", "font-family": "Newsreader, Georgia, serif", "font-size": "13" });
    ht.textContent = "Four Families";
    svg.appendChild(ht);
    const hs = el("text", { x: cx, y: cy + 13, "text-anchor": "middle", fill: "#8C857B", "font-size": "9.5" });
    hs.textContent = "1620 – 2017";
    svg.appendChild(hs);

    // Render staggered blooming rings (65ms delay per generation!)
    byGen.forEach((items, g) => {
      if (!items.length) return;
      const ringG = el("g", { class: "bloom-ring", style: `animation-delay: ${g * 65}ms` });
      const r1 = radii[g], r2 = radii[g + 1], midR = (r1 + r2) / 2;
      items.forEach(({ s, a1, a2 }) => {
        const p = people[s.id];
        if (!p) return;
        const midA = (a1 + a2) / 2;
        const [mx, my] = polar(midR, midA);
        const wg = el("g", { class: "fan-wedge" });
        wg.appendChild(
          el("path", {
            class: "wedge-arc",
            d: wedgePath(r1, r2, a1, a2),
            fill: branchFill(s.branch, g),
            stroke: "#FBFBF8",
            "stroke-width": g < 3 ? "1.6" : "0.9",
          })
        );
        if (g <= 1) {
          const lbl = el("text", {
            x: mx,
            y: my + 3,
            "text-anchor": "middle",
            transform: `rotate(${midA.toFixed(1)}, ${mx.toFixed(1)}, ${my.toFixed(1)})`,
            fill: "#1C1A17",
            "font-family": "Newsreader, Georgia, serif",
            "font-size": g === 0 ? "12" : "9.5",
            "font-weight": "500",
          });
          lbl.textContent = shortFanName(p, g === 0 ? 18 : 14);
          wg.appendChild(lbl);
        }
        wg.addEventListener("mouseenter", (e) => showTooltip(`${p.name}${shortYears(p) ? " · " + shortYears(p) : ""}`, e.clientX, e.clientY));
        wg.addEventListener("mousemove", (e) => moveTooltip(e.clientX, e.clientY));
        wg.addEventListener("mouseleave", hideTooltip);
        wg.addEventListener("click", () => {
          hideTooltip();
          navigate("tree", { personId: s.id });
        });
        ringG.appendChild(wg);
      });
      svg.appendChild(ringG);
    });

    const replayBtn = document.getElementById("homeFanReplayBtn");
    if (replayBtn) {
      replayBtn.onclick = () => renderHomeBloomingFan();
    }
  }

  // MODE D: Full-Screen Cinematic Homeland Montage
  const MONTAGE_SLIDES = [
    { image: "media/places/rogaland.jpg", year: "1658 – 1858", caption: "Årdalsfjord, Rogaland, Norway — Berge Jonson Uhr & Ikdal line" },
    { image: "media/artifacts/mayflower.jpg", year: "1620", caption: "Plymouth Harbor — Elder William & Love Brewster aboard the Mayflower" },
    { image: "media/places/bonavista.jpg", year: "1762 – 1955", caption: "Bonavista Bay, Newfoundland — Tulk, Davis & Norris outports" },
    { image: "media/places/hjartdal.jpg", year: "1471 – 1871", caption: "Hjartdal, Telemark, Norway — Home of 1471 Risvolloftet & Anne Risvoll" },
    { image: "media/places/grayson-va.jpg", year: "1795 – 1900", caption: "Grayson County, Virginia — Robert Parsons Brick House & VA Delegate" },
    { image: "media/places/ogle-il.jpg", year: "1860 – 1970", caption: "Polo, Ogle County, Illinois — Albright, Horton & Myers convergence" },
  ];

  function startHomeMontage() {
    const stage = document.getElementById("montageSlides");
    const dots = document.getElementById("montageDots");
    if (!stage || !dots) return;

    stage.innerHTML = MONTAGE_SLIDES.map(
      (s, i) => `<div class="montage-slide ${i === state.montageIndex ? "active" : ""}" style="background-image:url('${esc(s.image)}')"></div>`
    ).join("");
    dots.innerHTML = MONTAGE_SLIDES.map(
      (_, i) => `<button class="montage-dot ${i === state.montageIndex ? "active" : ""}" data-m-idx="${i}" aria-label="Slide ${i + 1}"></button>`
    ).join("");

    dots.querySelectorAll("[data-m-idx]").forEach((btn) =>
      btn.addEventListener("click", () => {
        showMontageSlide(Number(btn.dataset.mIdx));
        resetMontageTimer();
      })
    );

    showMontageSlide(state.montageIndex);
    resetMontageTimer();
  }

  function showMontageSlide(idx) {
    state.montageIndex = idx % MONTAGE_SLIDES.length;
    const cur = MONTAGE_SLIDES[state.montageIndex];
    document.getElementById("montageYear").textContent = cur.year;
    document.getElementById("montageCaption").textContent = cur.caption;
    document.querySelectorAll("#montageSlides .montage-slide").forEach((el, i) => {
      if (i === state.montageIndex) {
        // Restart Ken Burns cleanly
        el.classList.remove("active");
        void el.offsetWidth;
        el.classList.add("active");
      } else {
        el.classList.remove("active");
      }
    });
    document.querySelectorAll("#montageDots .montage-dot").forEach((d, i) => d.classList.toggle("active", i === state.montageIndex));
  }

  function resetMontageTimer() {
    if (state.montageTimer) clearInterval(state.montageTimer);
    state.montageTimer = setInterval(() => showMontageSlide(state.montageIndex + 1), 6500);
  }

  // MODE A: LIVING MIGRATION ATLAS (REAL LEAFLET MAP + PIXEL-LOCKED GLOWING ARCS)
  function ensureHomeMapInitialized() {
    if (homeMapInitialized || typeof L === "undefined") return;
    homeLeafletMap = L.map("homeMap", {
      center: [48, -48],
      zoom: 3,
      minZoom: 2,
      maxZoom: 10,
      zoomControl: false,
      attributionControl: true,
    });
    applyHomeMapStyle();
    fitHomeMapView();
    homeMapInitialized = true;

    document.getElementById("homePauseBtn")?.addEventListener("click", () => {
      state.homePaused = !state.homePaused;
      const btn = document.getElementById("homePauseBtn");
      if (btn) btn.textContent = state.homePaused ? "▶" : "❚❚";
    });
    document.getElementById("homeReplayBtn")?.addEventListener("click", () => {
      state.homeElapsed = 0;
      state.homePaused = false;
      const btn = document.getElementById("homePauseBtn");
      if (btn) btn.textContent = "❚❚";
    });
  }

  function applyHomeMapStyle() {
    if (!homeLeafletMap) return;
    if (homeBaseLayer) homeLeafletMap.removeLayer(homeBaseLayer);
    if (homeRefLayer) homeLeafletMap.removeLayer(homeRefLayer);

    const tilePane = homeLeafletMap.getPane("tilePane");
    if (state.homeStyle === "minimal") {
      tilePane?.classList.add("minimal-tone");
      homeBaseLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
        attribution: "&copy; Esri · World Light Gray",
        maxZoom: 12,
      }).addTo(homeLeafletMap);
      homeRefLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 12,
        opacity: 0.72,
      }).addTo(homeLeafletMap);
    } else {
      tilePane?.classList.remove("minimal-tone");
      homeBaseLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}", {
        attribution: "&copy; Esri · National Geographic",
        maxZoom: 12,
      }).addTo(homeLeafletMap);
      homeRefLayer = null;
    }
  }

  function fitHomeMapView() {
    if (!homeLeafletMap) return;
    // Frame North America, Newfoundland, UK, Netherlands, Germany & Norway crisply (with room for hero card bottom-left)
    homeLeafletMap.fitBounds(
      [
        [24, -124],
        [63, 18],
      ],
      { paddingTopLeft: [30, 50], paddingBottomRight: [30, 60] }
    );
  }

  function renderHomeBranchPills() {
    const host = document.getElementById("homeBranchPills");
    host.innerHTML = ["hanson", "albright", "parsons", "tulk"]
      .map((k) => {
        const b = branches[k];
        return `<button class="home-branch-pill" data-home-branch="${k}"><span class="swatch-dot" style="background:${b.accent}"></span>${esc(b.short)}</button>`;
      })
      .join("");

    host.querySelectorAll("[data-home-branch]").forEach((btn) => {
      btn.addEventListener("mouseenter", () => (state.homeHoverBranch = btn.dataset.homeBranch));
      btn.addEventListener("mouseleave", () => (state.homeHoverBranch = null));
      btn.addEventListener("click", () => navigate("tree", { branch: btn.dataset.homeBranch }));
    });
  }

  function startHomeAtlas() {
    ensureHomeMapInitialized();
    setTimeout(() => {
      if (homeLeafletMap) {
        homeLeafletMap.invalidateSize();
        fitHomeMapView();
      }
    }, 60);

    const canvas = document.getElementById("homeAtlasCanvas");
    const ctx = canvas.getContext("2d");
    const eraYearEl = document.getElementById("homeEraYear");
    const eraCapEl = document.getElementById("homeEraCaption");

    const milestones = [
      { t: 0.0, yr: "1471", cap: "Risvolloftet raised in Hjartdal, Telemark, Norway" },
      { t: 0.18, yr: "1620", cap: "Elder William & Love Brewster cross on the Mayflower" },
      { t: 0.38, yr: "1750", cap: "Johann Jacob Brumbach lands in Philadelphia on Ship Nancy" },
      { t: 0.56, yr: "1809", cap: "Thomas Tulk & William Davis sail from Dorset to Bonavista Bay" },
      { t: 0.74, yr: "1871", cap: "Norwegian & Brethren pioneers settle Illinois & Iowa prairies" },
      { t: 0.9, yr: "1955", cap: "Four centuries converge across Iowa, Illinois, Newfoundland & Washington" },
    ];

    const branchCaptions = {
      hanson: { yr: "1658–2008", cap: "Rogaland fjords & Hjartdal, Telemark → Baker, IL → Linn Grove, IA" },
      albright: { yr: "1750–2003", cap: "Germany → Ship Nancy → Hagerstown & Morrison's Cove → Polo, IL" },
      parsons: { yr: "1620–2017", cap: "Mayflower (1620) & Grayson County, VA → Cloverland, WA" },
      tulk: { yr: "1762–1955", cap: "Dorset, England → Pinchard's Island & Newtown, NL → St. John's" },
    };

    // Precompute smooth geodesic-like curved arcs for all journeys
    const precomputed = journeys.map((j) => {
      // On Home North-Atlantic framing, keep India mission arc subtly included when hovering Parsons
      const stops = j.stops.filter((s) => s.lng < 30 || j.id !== "mayflower");
      const segs = [];
      for (let i = 0; i < stops.length - 1; i++) {
        segs.push(makeCurvedArc([stops[i].lat, stops[i].lng], [stops[i + 1].lat, stops[i + 1].lng], 40));
      }
      return { journey: j, stops, segs };
    });

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();

    function project(lat, lng) {
      if (homeLeafletMap) {
        const pt = homeLeafletMap.latLngToContainerPoint([lat, lng]);
        return [pt.x, pt.y];
      }
      return [0, 0];
    }

    function drawPillLabel(text, x, y, color, alpha) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = "500 11px Inter, -apple-system, sans-serif";
      const tw = ctx.measureText(text).width;
      const padX = 7, h = 20;
      const rx = x + 9, ry = y - h / 2;
      ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
      ctx.strokeStyle = "rgba(28, 26, 23, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(rx, ry, tw + padX * 2, h, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#1C1A17";
      ctx.fillText(text, rx + padX, y + 3.8);
      ctx.restore();
    }

    let lastTs = performance.now();

    function draw(ts) {
      const dt = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;
      if (!state.homePaused) state.homeElapsed += dt;

      const W = window.innerWidth;
      const H = window.innerHeight;
      ctx.clearRect(0, 0, W, H);

      const cycle = (state.homeElapsed % 17) / 17;
      const prog = Math.min(1, cycle * 1.22);

      // Update top-center Era Pill
      if (state.homeHoverBranch && branchCaptions[state.homeHoverBranch]) {
        const bc = branchCaptions[state.homeHoverBranch];
        eraYearEl.textContent = bc.yr;
        eraCapEl.textContent = bc.cap;
      } else {
        let curM = milestones[0];
        for (const m of milestones) if (prog >= m.t) curM = m;
        if (eraYearEl.textContent !== curM.yr) {
          eraYearEl.textContent = curM.yr;
          eraCapEl.textContent = curM.cap;
        }
      }

      // Draw luminous glowing migration trajectories directly over real Leaflet coastlines
      precomputed.forEach(({ journey: j, stops, segs }, jIdx) => {
        const dimmed = state.homeHoverBranch && j.branch !== state.homeHoverBranch;
        const focused = state.homeHoverBranch && j.branch === state.homeHoverBranch;
        const totalSegs = segs.length;
        const jProg = focused ? 1 : Math.max(0, Math.min(1, (prog - jIdx * 0.035) / 0.84));
        const activeSegFloat = jProg * totalSegs;

        for (let i = 0; i < totalSegs; i++) {
          const segFrac = Math.max(0, Math.min(1, activeSegFloat - i));
          if (segFrac <= 0) continue;
          const arcPts = segs[i];
          const count = Math.max(2, Math.floor(arcPts.length * segFrac));

          // Soft outer luminous halo
          ctx.beginPath();
          for (let k = 0; k < count; k++) {
            const [x, y] = project(arcPts[k][0], arcPts[k][1]);
            if (k === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = j.color;
          ctx.globalAlpha = dimmed ? 0.05 : focused ? 0.28 : 0.18;
          ctx.lineWidth = focused ? 8 : 6;
          ctx.lineCap = "round";
          ctx.stroke();

          // Crisp silk core trajectory
          ctx.beginPath();
          for (let k = 0; k < count; k++) {
            const [x, y] = project(arcPts[k][0], arcPts[k][1]);
            if (k === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = j.color;
          ctx.globalAlpha = dimmed ? 0.14 : focused ? 1 : 0.82;
          ctx.lineWidth = focused ? 3 : 2.2;
          ctx.stroke();

          // Glowing traveling pulse head
          if (segFrac < 1 && !dimmed) {
            const head = arcPts[count - 1];
            const [hx, hy] = project(head[0], head[1]);
            const grad = ctx.createRadialGradient(hx, hy, 1, hx, hy, 14);
            grad.addColorStop(0, j.color);
            grad.addColorStop(1, "rgba(255,255,255,0)");
            ctx.globalAlpha = 0.75;
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(hx, hy, 14, 0, Math.PI * 2);
            ctx.fill();

            ctx.globalAlpha = 1;
            ctx.fillStyle = "#FFFFFF";
            ctx.beginPath();
            ctx.arc(hx, hy, 3.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = j.color;
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }

        // Crisp node markers & selective pill labels
        stops.forEach((st, sIdx) => {
          if (activeSegFloat < sIdx - 0.08) return;
          const [sx, sy] = project(st.lat, st.lng);
          const isEnd = sIdx === 0 || sIdx === stops.length - 1;
          ctx.globalAlpha = dimmed ? 0.15 : 0.96;
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(sx, sy, focused ? 5 : isEnd ? 4.4 : 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = j.color;
          ctx.lineWidth = 2.1;
          ctx.stroke();

          if (!dimmed && (focused || isEnd)) {
            drawPillLabel(st.name.split(",")[0], sx, sy, j.color, focused ? 0.96 : 0.82);
          }
        });
        ctx.globalAlpha = 1;
      });

      state.homeAnimFrame = requestAnimationFrame(draw);
    }

    if (state.homeAnimFrame) cancelAnimationFrame(state.homeAnimFrame);
    state.homeAnimFrame = requestAnimationFrame(draw);
  }

  // =========================================================================
  // VIEW 2: FULL-SCREEN FAMILY TREE (RADIAL FAN CHART + PEDIGREE + INDEX)
  // =========================================================================
  function isPersonVisible(p) {
    if (state.treeBranch !== "all" && p.branch !== state.treeBranch) return false;
    return true;
  }

  function isPersonDimmed(p) {
    if (state.treeBranch !== "all" && p.branch !== state.treeBranch) return true;
    if (state.treeHighlight === "mayflower" && !p.mayflower) return true;
    if (state.treeHighlight === "nl" && !p.nlConvergence) return true;
    if (state.treeHighlight === "artifacts" && (!p.artifactIds || !p.artifactIds.length)) return true;
    return false;
  }

  function renderTreeView() {
    const canvasWrap = document.getElementById("treeCanvasWrap");
    const listWrap = document.getElementById("treeListView");
    const isList = state.treeMode === "list";
    canvasWrap.classList.toggle("hidden", isList);
    listWrap.classList.toggle("hidden", !isList);

    if (isList) {
      renderTreeIndex();
    } else if (state.treeMode === "fan") {
      renderRadialFanChart();
    } else {
      renderModernPedigree();
    }
  }

  function shortFanName(p, maxChars) {
    if (!p) return "";
    // For grandparents (gen 0), use warm crisp name
    if (p.id === "I1") return "Jim Hanson";
    if (p.id === "I2") return "Virginia Albright";
    if (p.id === "I3") return "Graeson Parsons";
    if (p.id === "I4") return "Lorraine Tulk";
    let name = p.name || "";
    if (name.length <= maxChars) return name;
    // Drop middle names cleanly first (keep First + Last + Jr./Sr.)
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 3) {
      const last = parts[parts.length - 1];
      const suffix = /^(Jr\.|Sr\.|II|III|IV|V|VI)$/i.test(last);
      const simplified = suffix && parts.length >= 4
        ? `${parts[0]} ${parts[parts.length - 2]} ${last}`
        : `${parts[0]} ${last}`;
      if (simplified.length <= maxChars) return simplified;
      name = simplified;
    }
    return truncate(name, maxChars);
  }

  function renderRadialFanChart() {
    const bg = document.getElementById("treeLayerBg");
    const edges = document.getElementById("treeLayerEdges");
    const nodes = document.getElementById("treeLayerNodes");
    bg.innerHTML = "";
    edges.innerHTML = "";
    nodes.innerHTML = "";

    const NS = "http://www.w3.org/2000/svg";
    const el = (tag, attrs = {}) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };

    // Clean <defs> for per-wedge clipPaths so text can NEVER spill outside its boundary
    const defs = el("defs", {});
    bg.appendChild(defs);

    const cx = 1200;
    const cy = 1480;
    const totalSpanDeg = 204;
    const startDeg = -102;
    const quadSpan = totalSpanDeg / 4; // 51 deg per grandparent

    // Generous radial ring depths so names have clean breathing room
    const ringWidths = [112, 102, 118, 114, 112, 110, 108, 106, 104, 104, 102, 102, 102];
    const innerR0 = 96;
    const radii = [innerR0];
    for (let g = 0; g < 13; g++) {
      radii.push(radii[g] + ringWidths[g]);
    }

    const maxG = state.treeMaxGen;
    const maxR = radii[maxG];
    fanGeometry = { cx, cy, maxR, slotCenters: {} };

    function polar(r, deg) {
      const rad = ((deg - 90) * Math.PI) / 180;
      return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
    }

    function wedgePath(r1, r2, a1, a2) {
      const [x1, y1] = polar(r1, a1);
      const [x2, y2] = polar(r2, a1);
      const [x3, y3] = polar(r2, a2);
      const [x4, y4] = polar(r1, a2);
      const large = a2 - a1 > 180 ? 1 : 0;
      return `M ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)} A ${r2} ${r2} 0 ${large} 1 ${x3.toFixed(2)} ${y3.toFixed(2)} L ${x4.toFixed(2)} ${y4.toFixed(2)} A ${r1} ${r1} 0 ${large} 0 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`;
    }

    function rimArcPath(r, a1, a2) {
      const [x1, y1] = polar(r, a1);
      const [x2, y2] = polar(r, a2);
      const large = a2 - a1 > 180 ? 1 : 0;
      return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
    }

    // Build Balanced Subtree Sunburst layout so deep branches (Mayflower, 1658 Norway, NL) never crush into hairlines!
    const visibleSlots = fanSlots.filter((s) => s.gen < maxG);
    const slotMap = new Map();
    visibleSlots.forEach((s) => slotMap.set(`${s.quad}:${s.gen}:${s.idx}`, s));

    const weightCache = new Map();
    function getWeight(q, g, idx) {
      const key = `${q}:${g}:${idx}`;
      if (weightCache.has(key)) return weightCache.get(key);
      if (!slotMap.has(key)) return 0;
      const wL = getWeight(q, g + 1, idx * 2);
      const wR = getWeight(q, g + 1, idx * 2 + 1);
      // Leaf = 1; internal node = sum of populated parent subtrees
      const w = wL + wR === 0 ? 1 : Math.max(1, wL + wR);
      weightCache.set(key, w);
      return w;
    }

    const layoutItems = [];
    function assignAngles(q, g, idx, a1, a2) {
      const key = `${q}:${g}:${idx}`;
      const slot = slotMap.get(key);
      if (!slot) return;
      layoutItems.push({ slot, a1, a2 });

      const kL = `${q}:${g + 1}:${idx * 2}`;
      const kR = `${q}:${g + 1}:${idx * 2 + 1}`;
      const hasL = slotMap.has(kL);
      const hasR = slotMap.has(kR);
      if (!hasL && !hasR) return;

      if (hasL && hasR) {
        const wL = getWeight(q, g + 1, idx * 2);
        const wR = getWeight(q, g + 1, idx * 2 + 1);
        // Keep Ring 0->1 balanced, and blend 80% proportional subtree weight / 20% equal split outward
        const propFrac = wL / (wL + wR);
        const frac = g === 0 ? 0.5 : propFrac * 0.8 + 0.5 * 0.2;
        const mid = a1 + (a2 - a1) * frac;
        assignAngles(q, g + 1, idx * 2, a1, mid);
        assignAngles(q, g + 1, idx * 2 + 1, mid, a2);
      } else if (hasL) {
        assignAngles(q, g + 1, idx * 2, a1, a2);
      } else {
        assignAngles(q, g + 1, idx * 2 + 1, a1, a2);
      }
    }

    for (let q = 0; q < 4; q++) {
      const qa1 = startDeg + q * quadSpan;
      const qa2 = qa1 + quadSpan;
      assignAngles(q, 0, 0, qa1, qa2);
    }

    // Center hub medallion with subtle 4-branch colored ring
    const hub = el("g", {});
    hub.appendChild(el("circle", { cx, cy, r: innerR0 - 10, fill: "#FFFFFF", stroke: "rgba(28,26,23,0.1)", "stroke-width": "1.4" }));
    ["hanson", "albright", "parsons", "tulk"].forEach((br, q) => {
      const qa1 = startDeg + q * quadSpan + 1.5;
      const qa2 = startDeg + (q + 1) * quadSpan - 1.5;
      hub.appendChild(el("path", { d: rimArcPath(innerR0 - 5, qa1, qa2), fill: "none", stroke: branchAccent(br), "stroke-width": "2.4", "stroke-linecap": "round", opacity: "0.7" }));
    });
    const hubTitle = el("text", { x: cx, y: cy - 6, "text-anchor": "middle", fill: "#1C1A17", "font-family": "Newsreader, Georgia, serif", "font-size": "16", "font-weight": "500" });
    hubTitle.textContent = "Four Families";
    hub.appendChild(hubTitle);
    const hubSub = el("text", { x: cx, y: cy + 14, "text-anchor": "middle", fill: "#8C857B", "font-family": "Inter, sans-serif", "font-size": "11" });
    hubSub.textContent = "146 Verified Ancestors";
    hub.appendChild(hubSub);
    bg.appendChild(hub);

    // Subtle concentric generation guide arcs behind wedges
    for (let g = 1; g <= maxG; g++) {
      bg.appendChild(el("path", { d: rimArcPath(radii[g], startDeg, startDeg + totalSpanDeg), fill: "none", stroke: "rgba(28,26,23,0.04)", "stroke-width": "1" }));
    }

    // Render every wedge with exact clipPath & crystal-clear typography
    layoutItems.forEach(({ slot, a1, a2 }, itemIdx) => {
      const p = people[slot.id];
      if (!p) return;
      const r1 = radii[slot.gen];
      const r2 = radii[slot.gen + 1];
      const midA = (a1 + a2) / 2;
      const midR = (r1 + r2) / 2;
      const [mx, my] = polar(midR, midA);
      const ringDepth = r2 - r1;
      const arcSpanPx = (((a2 - a1) * Math.PI) / 180) * midR;

      if (!fanGeometry.slotCenters[slot.id]) {
        fanGeometry.slotCenters[slot.id] = { x: mx, y: my, gen: slot.gen };
      }

      const dimmed = isPersonDimmed(p);
      const selected = state.selectedPersonId === slot.id;
      const hasArt = p.artifactIds && p.artifactIds.length > 0;
      const fill = selected ? "#1C1A17" : branchFill(slot.branch, slot.gen);
      const dPath = wedgePath(r1, r2, a1, a2);

      // ClipPath matching wedge interior (with tiny padding)
      const clipId = `wc-${itemIdx}`;
      const cp = el("clipPath", { id: clipId });
      cp.appendChild(el("path", { d: wedgePath(r1 + 3, r2 - 4, a1 + 0.12, a2 - 0.12) }));
      defs.appendChild(cp);

      const g = el("g", {
        class: "fan-wedge",
        "data-person-id": slot.id,
        opacity: dimmed ? "0.14" : "1",
      });

      g.appendChild(
        el("path", {
          class: "wedge-arc",
          d: dPath,
          fill,
          stroke: selected ? "#1C1A17" : "#FBFBF8",
          "stroke-width": slot.gen < 3 ? "2" : "1.2",
        })
      );

      // Sleek outer-rim artifact accent bar (zero text collision!)
      if (hasArt && !dimmed) {
        const padDeg = Math.min(0.4, (a2 - a1) * 0.12);
        g.appendChild(
          el("path", {
            d: rimArcPath(r2 - 2.4, a1 + padDeg, a2 - padDeg),
            fill: "none",
            stroke: selected ? "#F5C26B" : branchAccent(slot.branch),
            "stroke-width": "3",
            "stroke-linecap": "round",
            opacity: "0.88",
          })
        );
      }

      const textFill = selected ? "#FFFFFF" : "#1C1A17";
      const subFill = selected ? "rgba(255,255,255,0.72)" : "#6F685E";
      const labelGroup = el("g", {
        class: "fan-label-group",
        "clip-path": `url(#${clipId})`,
        "data-gen": String(slot.gen),
        "data-arc-px": arcSpanPx.toFixed(1),
      });

      if (slot.gen <= 1) {
        // Rings 0 & 1: Clean tangential 2-line layout (First Last + Years)
        const rot = midA;
        const nameSize = slot.gen === 0 ? 15.5 : 13;
        const maxCh = Math.max(10, Math.floor((arcSpanPx * 0.85) / (nameSize * 0.54)));
        const lbl = el("text", {
          x: mx,
          y: my - 4,
          "text-anchor": "middle",
          transform: `rotate(${rot.toFixed(2)}, ${mx.toFixed(2)}, ${my.toFixed(2)})`,
          fill: textFill,
          "font-family": "Newsreader, Georgia, serif",
          "font-size": String(nameSize),
          "font-weight": "500",
        });
        lbl.textContent = shortFanName(p, maxCh);
        labelGroup.appendChild(lbl);

        const yrs = shortYears(p);
        if (yrs) {
          const sub = el("text", {
            x: mx,
            y: my + 12,
            "text-anchor": "middle",
            transform: `rotate(${rot.toFixed(2)}, ${mx.toFixed(2)}, ${my.toFixed(2)})`,
            fill: subFill,
            "font-family": "Inter, sans-serif",
            "font-size": slot.gen === 0 ? "10.5" : "9.5",
          });
          sub.textContent = yrs;
          labelGroup.appendChild(sub);
        }
      } else {
        // Rings 2..12: 100% consistent radial typography (reads left-to-right on BOTH sides, never upside-down!)
        const rot = midA < 0 ? midA + 90 : midA - 90;
        const availLen = ringDepth - 22;
        const fontSize = Math.max(7.2, Math.min(12.2, arcSpanPx * 0.32));
        const maxCh = Math.max(8, Math.floor(availLen / (fontSize * 0.54)));
        const yrs = shortYears(p);
        const showYears = yrs && arcSpanPx >= 28;

        const lbl = el("text", {
          x: mx,
          y: showYears ? my - fontSize * 0.42 : my,
          "text-anchor": "middle",
          "dominant-baseline": "central",
          transform: `rotate(${rot.toFixed(2)}, ${mx.toFixed(2)}, ${my.toFixed(2)})`,
          fill: textFill,
          "font-family": "Newsreader, Georgia, serif",
          "font-size": fontSize.toFixed(1),
          "font-weight": "500",
        });
        lbl.textContent = shortFanName(p, maxCh);
        labelGroup.appendChild(lbl);

        if (showYears) {
          const sub = el("text", {
            x: mx,
            y: my + fontSize * 0.68,
            "text-anchor": "middle",
            "dominant-baseline": "central",
            transform: `rotate(${rot.toFixed(2)}, ${mx.toFixed(2)}, ${my.toFixed(2)})`,
            fill: subFill,
            "font-family": "Inter, sans-serif",
            "font-size": Math.max(7, fontSize * 0.72).toFixed(1),
          });
          sub.textContent = yrs;
          labelGroup.appendChild(sub);
        }
      }

      g.appendChild(labelGroup);

      g.addEventListener("mouseenter", (e) => {
        showTooltip(`${p.name}${shortYears(p) ? " · " + shortYears(p) : ""}`, e.clientX, e.clientY);
        nodes.querySelectorAll(`[data-person-id="${slot.id}"] path.wedge-arc`).forEach((pt) => {
          pt.setAttribute("stroke", "#1C1A17");
          pt.setAttribute("stroke-width", "2.2");
        });
      });
      g.addEventListener("mousemove", (e) => moveTooltip(e.clientX, e.clientY));
      g.addEventListener("mouseleave", () => {
        hideTooltip();
        nodes.querySelectorAll(`[data-person-id="${slot.id}"] path.wedge-arc`).forEach((pt) => {
          pt.setAttribute("stroke", state.selectedPersonId === slot.id ? "#1C1A17" : "#FBFBF8");
          pt.setAttribute("stroke-width", slot.gen < 3 ? "2" : "1.2");
        });
      });
      g.addEventListener("click", () => {
        openProfileSheet(slot.id, { centerInTree: false });
        renderRadialFanChart();
      });

      nodes.appendChild(g);
    });

    applyTreeTransform();
  }

  // Sleek Modern Pedigree Tree Mode (optional toggle)
  function renderModernPedigree() {
    const bg = document.getElementById("treeLayerBg");
    const edges = document.getElementById("treeLayerEdges");
    const nodes = document.getElementById("treeLayerNodes");
    bg.innerHTML = "";
    edges.innerHTML = "";
    nodes.innerHTML = "";

    const NS = "http://www.w3.org/2000/svg";
    const el = (tag, attrs = {}) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };

    const CW = 192, CH = 64, CGAP = 18, GGAP = 44, RH = 122;
    const positions = {};
    const genUnits = {};
    let maxW = 0;

    for (let g = 0; g <= 12; g++) {
      const ids = (genOrder[String(g)] || []).filter((id) => isPersonVisible(people[id]));
      if (!ids.length) continue;
      const used = new Set();
      const units = [];
      ids.forEach((id) => {
        if (used.has(id)) return;
        const sp = (spousesOf[id] || []).find((s) => ids.includes(s.id) && !used.has(s.id));
        if (sp) {
          used.add(id);
          used.add(sp.id);
          units.push([id, sp.id]);
        } else {
          used.add(id);
          units.push([id]);
        }
      });
      genUnits[g] = units;
      let w = 0;
      units.forEach((u, i) => {
        w += u.length === 2 ? CW * 2 + CGAP : CW;
        if (i < units.length - 1) w += GGAP;
      });
      if (w > maxW) maxW = w;
    }

    const centerX = Math.max(maxW / 2 + 120, 600);
    let row = 0;
    for (let g = 0; g <= 12; g++) {
      const units = genUnits[g];
      if (!units) continue;
      let rw = 0;
      units.forEach((u, i) => {
        rw += u.length === 2 ? CW * 2 + CGAP : CW;
        if (i < units.length - 1) rw += GGAP;
      });
      let x = centerX - rw / 2;
      const y = 70 + row * RH;
      const lbl = el("text", { x: 24, y: y - 14, fill: "#A29B90", "font-size": "11", "font-weight": "600" });
      lbl.textContent = (genLabels[String(g)] || "").toUpperCase();
      bg.appendChild(lbl);

      units.forEach((u, i) => {
        if (u.length === 2) {
          positions[u[0]] = { x, y };
          positions[u[1]] = { x: x + CW + CGAP, y };
          x += CW * 2 + CGAP;
        } else {
          positions[u[0]] = { x, y };
          x += CW;
        }
        if (i < units.length - 1) x += GGAP;
      });
      row++;
    }

    pedLayout = { positions, width: centerX * 2, height: 120 + row * RH, cw: CW, ch: CH };

    // Fine hairline Bezier connectors
    families.forEach((f) => {
      const hp = f.husb && positions[f.husb];
      const wp = f.wife && positions[f.wife];
      if (!hp && !wp) return;
      let ax, ay;
      if (hp && wp) {
        const y = hp.y + CH / 2;
        const x1 = Math.min(hp.x, wp.x) + CW;
        const x2 = Math.max(hp.x, wp.x);
        edges.appendChild(el("line", { x1, y1: y, x2, y2: y, stroke: "rgba(28,26,23,0.22)", "stroke-width": "1.2" }));
        ax = (x1 + x2) / 2;
        ay = y;
      } else {
        const p = hp || wp;
        ax = p.x + CW / 2;
        ay = p.y;
      }
      f.chil.forEach((cid) => {
        const cp = positions[cid];
        if (!cp) return;
        const cx = cp.x + CW / 2;
        const cy = cp.y + CH;
        const py = hp && wp ? hp.y : ay;
        const my = (cy + py) / 2;
        edges.appendChild(
          el("path", {
            d: `M ${cx} ${cy} C ${cx} ${my}, ${ax} ${my}, ${ax} ${hp && wp ? ay : py}`,
            fill: "none",
            stroke: "rgba(28,26,23,0.18)",
            "stroke-width": "1.2",
          })
        );
      });
    });

    // Minimal glassmorphic cards
    Object.entries(positions).forEach(([id, pos]) => {
      const p = people[id];
      const sel = state.selectedPersonId === id;
      const dim = isPersonDimmed(p);
      const hasArt = p.artifactIds && p.artifactIds.length > 0;
      const g = el("g", { class: "ped-node", transform: `translate(${pos.x},${pos.y})`, opacity: dim ? "0.18" : "1" });
      g.appendChild(
        el("rect", {
          width: CW,
          height: CH,
          rx: 12,
          fill: sel ? "#1C1A17" : "#FFFFFF",
          stroke: sel ? "#1C1A17" : "rgba(28,26,23,0.12)",
          "stroke-width": sel ? "1.6" : "1",
        })
      );
      g.appendChild(el("circle", { cx: 14, cy: 22, r: 4, fill: branchAccent(p.branch) }));
      const nm = el("text", { x: 25, y: 26, fill: sel ? "#FFFFFF" : "#1C1A17", "font-family": "Newsreader, Georgia, serif", "font-size": "13.5", "font-weight": "500" });
      nm.textContent = truncate(p.name, 22);
      g.appendChild(nm);
      const sub = el("text", { x: 25, y: 45, fill: sel ? "rgba(255,255,255,0.68)" : "#8C857B", "font-size": "11" });
      sub.textContent = truncate(shortYears(p) || p.birthPlace || "", 26);
      g.appendChild(sub);
      if (hasArt) {
        g.appendChild(el("circle", { cx: CW - 14, cy: 22, r: 3.5, fill: "#D97706" }));
      }
      g.addEventListener("click", () => {
        openProfileSheet(id, { centerInTree: false });
        renderModernPedigree();
      });
      nodes.appendChild(g);
    });

    applyTreeTransform();
  }

  function renderTreeIndex() {
    const host = document.getElementById("treeListContainer");
    let html = "";
    for (let g = 0; g <= 12; g++) {
      const ids = (genOrder[String(g)] || []).filter((id) => !isPersonDimmed(people[id]));
      if (!ids.length) continue;
      html += `
        <section>
          <h2 class="index-gen-head">${esc(genLabels[String(g)])}<span>${ids.length} ancestors</span></h2>
          <div class="index-grid">
            ${ids
              .map((id) => {
                const p = people[id];
                return `
                <button class="index-card" data-open-person="${id}">
                  <div class="index-card-top">
                    <span class="index-card-name">${esc(p.name)}</span>
                    <span class="swatch-dot" style="background:${branchAccent(p.branch)}"></span>
                  </div>
                  <span class="index-card-meta">${esc(shortYears(p) || "Dates unrecorded")}</span>
                  <span class="index-card-meta">${esc(truncate(p.birthPlace || p.deathPlace || "", 34))}</span>
                </button>`;
              })
              .join("")}
          </div>
        </section>`;
    }
    host.innerHTML = html;
  }

  // Pan & Zoom helpers for Tree SVG
  function initTreeInteractions() {
    const svg = document.getElementById("treeSvg");
    let dragging = false, sx = 0, sy = 0, stx = 0, sty = 0;

    svg.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".fan-wedge") || e.target.closest(".ped-node")) return;
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      stx = state.tx;
      sty = state.ty;
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      state.tx = stx + (e.clientX - sx);
      state.ty = sty + (e.clientY - sy);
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
        const next = Math.max(0.22, Math.min(3.8, state.zoom * factor));
        const r = next / state.zoom;
        state.tx = mx - (mx - state.tx) * r;
        state.ty = my - (my - state.ty) * r;
        state.zoom = next;
        applyTreeTransform();
      },
      { passive: false }
    );
  }

  function applyTreeTransform() {
    const vp = document.getElementById("treeViewport");
    if (vp) vp.setAttribute("transform", `translate(${state.tx}, ${state.ty}) scale(${state.zoom})`);
    const val = document.getElementById("treeZoomVal");
    if (val) val.textContent = `${Math.round(state.zoom * 100)}%`;

    // Zoom-aware progressive label reveal (keeps zoomed-out fan sculptural & crisp!)
    if (state.treeMode === "fan") {
      document.querySelectorAll("#treeLayerNodes .fan-label-group").forEach((lg) => {
        const gen = Number(lg.getAttribute("data-gen") || 0);
        if (gen <= 1) {
          lg.style.opacity = "1";
          return;
        }
        const screenArc = Number(lg.getAttribute("data-arc-px") || 0) * state.zoom;
        lg.style.opacity = screenArc < 8.5 ? "0" : screenArc < 13 ? "0.55" : "1";
      });
    }
  }

  function zoomTreeBy(factor) {
    const svg = document.getElementById("treeSvg");
    const rect = svg.getBoundingClientRect();
    const cx = rect.width / 2, cy = rect.height / 2;
    const next = Math.max(0.22, Math.min(3.8, state.zoom * factor));
    const r = next / state.zoom;
    state.tx = cx - (cx - state.tx) * r;
    state.ty = cy - (cy - state.ty) * r;
    state.zoom = next;
    applyTreeTransform();
  }

  function fitTreeCanvas() {
    const svg = document.getElementById("treeSvg");
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    if (state.treeMode === "fan" && fanGeometry) {
      const fanW = fanGeometry.maxR * 2.15;
      const fanH = fanGeometry.maxR * 1.24;
      const z = Math.min((rect.width - 80) / fanW, (rect.height - 130) / fanH);
      state.zoom = Math.max(0.28, Math.min(1.15, z));
      state.tx = rect.width / 2 - fanGeometry.cx * state.zoom;
      state.ty = rect.height - 96 - fanGeometry.cy * state.zoom + (fanGeometry.maxR * 0.08 * state.zoom);
    } else if (pedLayout) {
      const z = Math.min((rect.width - 80) / pedLayout.width, (rect.height - 140) / pedLayout.height);
      state.zoom = Math.max(0.24, Math.min(0.95, z));
      state.tx = (rect.width - pedLayout.width * state.zoom) / 2;
      state.ty = 40;
    }
    applyTreeTransform();
  }

  function centerTreeOnPerson(pid) {
    const svg = document.getElementById("treeSvg");
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // Account for floating right sheet (~420px)
    const targetCx = rect.width > 960 ? (rect.width - 420) / 2 : rect.width / 2;
    const targetCy = rect.height / 2;

    if (state.treeMode === "fan" && fanGeometry && fanGeometry.slotCenters[pid]) {
      const pt = fanGeometry.slotCenters[pid];
      state.zoom = pt.gen >= 5 ? 1.45 : pt.gen >= 2 ? 1.05 : 0.72;
      state.tx = targetCx - pt.x * state.zoom;
      state.ty = targetCy - pt.y * state.zoom;
      applyTreeTransform();
    } else if (state.treeMode === "pedigree" && pedLayout && pedLayout.positions[pid]) {
      const pos = pedLayout.positions[pid];
      state.zoom = 0.95;
      state.tx = targetCx - (pos.x + pedLayout.cw / 2) * state.zoom;
      state.ty = targetCy - (pos.y + pedLayout.ch / 2) * state.zoom;
      applyTreeTransform();
    }
  }

  function showTooltip(text, x, y) {
    const tip = document.getElementById("treeTooltip");
    tip.textContent = text;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.classList.remove("hidden");
  }
  function moveTooltip(x, y) {
    const tip = document.getElementById("treeTooltip");
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  }
  function hideTooltip() {
    document.getElementById("treeTooltip")?.classList.add("hidden");
  }

  // =========================================================================
  // FLOATING FROSTED-GLASS ANCESTOR PROFILE SHEET
  // =========================================================================
  function openProfileSheet(pid, opts = {}) {
    const p = people[pid];
    if (!p) return;
    state.selectedPersonId = pid;
    if (opts.tab) state.profileTab = opts.tab;

    const sheet = document.getElementById("profileSheet");
    sheet.classList.remove("hidden");
    document.getElementById("profileEyebrow").textContent = (branches[p.branch] || branches.all).short;
    renderProfileSheetBody(p);

    if (opts.centerInTree && state.view === "tree" && state.treeMode !== "list") {
      setTimeout(() => centerTreeOnPerson(pid), 40);
    }
  }

  function closeProfileSheet() {
    document.getElementById("profileSheet")?.classList.add("hidden");
  }

  function renderProfileSheetBody(p) {
    const avatarHTML = p.portrait
      ? `<img src="${esc(p.portrait)}" alt="${esc(p.name)}" />`
      : `<span>${initials(p.name)}</span>`;

    const pathsHTML =
      p.paths && p.paths.length
        ? `<details class="paths-box" ${p.paths.length > 1 ? "open" : ""}>
            <summary>
              <span>↳ ${p.paths.length} family ${p.paths.length === 1 ? "path" : "paths"} to ${esc(p.paths[0].anchor)}</span>
              <span style="color:var(--ink-3)">▾</span>
            </summary>
            <div class="path-chain">
              ${p.paths
                .map(
                  (pa, idx) => `
                <div class="path-line">
                  ${p.paths.length > 1 ? `<strong>Path ${idx + 1}:</strong> ` : ""}
                  ${pa.chain
                    .map((cid) => `<button class="path-step-btn" data-open-person="${cid}">${esc(people[cid]?.name || cid)}</button>`)
                    .join(" → ")}
                </div>`
                )
                .join("")}
            </div>
          </details>`
        : "";

    const linkedArts = (p.artifactIds || []).map((aid) => artifactsById[aid]).filter(Boolean);
    const artStripHTML = linkedArts.length
      ? `<div class="section-micro">Artifacts &amp; Records (${linkedArts.length})</div>
         <div class="prof-art-strip">
           ${linkedArts
             .map(
               (a) => `
             <button class="prof-art-thumb" data-open-lightbox="${a.id}">
               <img src="${esc(a.image)}" alt="${esc(a.title)}" />
               <span>${esc(truncate(a.title, 36))}</span>
             </button>`
             )
             .join("")}
         </div>`
      : "";

    const eventsHTML = p.events && p.events.length
      ? `<div class="section-micro">Life Events</div>
         <div class="events-list">
           ${p.events
             .map(
               (ev) => `
             <div class="event-row">
               <div class="event-head"><strong>${esc(ev.type)}</strong>${ev.date ? esc(ev.date) : ""}</div>
               <div class="event-detail">${esc(ev.detail)}</div>
             </div>`
             )
             .join("")}
         </div>`
      : "";

    // Family tab
    const pInfo = parentsOf[p.id];
    const spList = spousesOf[p.id] || [];
    const chList = childrenOf[p.id] || [];
    const relBtn = (tid, role) => {
      const tp = people[tid];
      if (!tp) return "";
      return `
        <button class="rel-row" data-open-person="${tid}">
          <span>
            <span class="rel-row-name">${esc(tp.name)}</span>
            <span class="rel-row-sub">${esc(role)}${shortYears(tp) ? " · " + shortYears(tp) : ""}</span>
          </span>
          <span style="color:var(--ink-3)">→</span>
        </button>`;
    };

    const familyTabHTML = `
      ${pInfo && pInfo.parents.length ? `<div class="section-micro">Parents</div>${pInfo.parents.map((pid) => relBtn(pid, people[pid]?.sex === "M" ? "Father" : "Mother")).join("")}` : ""}
      ${spList.length ? `<div class="section-micro">Spouse</div>${spList.map((s) => relBtn(s.id, s.fam.marr ? `Married ${s.fam.marr}` : "Spouse")).join("")}` : ""}
      ${chList.length ? `<div class="section-micro">Children in Tree</div>${chList.map((cid) => relBtn(cid, "Child")).join("")}` : ""}
    `;

    // Sources tab
    const sourcesTabHTML =
      p.sources && p.sources.length
        ? p.sources
            .map((sid) => {
              const s = sources[sid];
              return s ? `<div class="src-row"><strong>${esc(s.title)}</strong>${esc(s.pub)}</div>` : "";
            })
            .join("")
        : `<p style="color:var(--ink-3);font-size:13px">No additional source citations recorded.</p>`;

    const storyTabHTML = `
      ${pathsHTML}
      ${p.note ? `<p class="prof-bio">${esc(p.note)}</p>` : ""}
      ${artStripHTML}
      ${eventsHTML}
    `;

    document.getElementById("profileSheetBody").innerHTML = `
      <div class="prof-head">
        <div class="prof-avatar">${avatarHTML}</div>
        <div>
          <h2 class="prof-name">${esc(p.name)}</h2>
          <div class="prof-sub">${esc(p.relationSummary)}${shortYears(p) ? " · " + shortYears(p) : ""}</div>
        </div>
      </div>
      <div class="sheet-tabs">
        <button class="sheet-tab ${state.profileTab === "story" ? "active" : ""}" data-prof-tab="story">Story</button>
        <button class="sheet-tab ${state.profileTab === "family" ? "active" : ""}" data-prof-tab="family">Family</button>
        <button class="sheet-tab ${state.profileTab === "sources" ? "active" : ""}" data-prof-tab="sources">Sources (${(p.sources || []).length})</button>
      </div>
      <div>
        ${state.profileTab === "story" ? storyTabHTML : state.profileTab === "family" ? familyTabHTML : sourcesTabHTML}
      </div>
    `;

    document.querySelectorAll("[data-prof-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        state.profileTab = b.dataset.profTab;
        renderProfileSheetBody(p);
      })
    );
  }

  // =========================================================================
  // VIEW 3: FULL-SCREEN PLACES & MIGRATION MAP
  // =========================================================================
  function ensureMapInitialized() {
    if (mapInitialized || typeof L === "undefined") return;
    leafletMap = L.map("leafletMap", {
      center: [45, -40],
      zoom: 3,
      minZoom: 2,
      maxZoom: 12,
      zoomControl: false,
    });
    mapOverlayGroup = L.layerGroup().addTo(leafletMap);
    applyMapStyle();
    mapInitialized = true;

    document.getElementById("tourPrevBtn").addEventListener("click", () => {
      stopTourPlayback();
      const stops = getActiveStops();
      if (!stops.length) return;
      state.tourIndex = state.tourIndex <= 0 ? stops.length - 1 : state.tourIndex - 1;
      focusTourStop(state.tourIndex);
    });
    document.getElementById("tourNextBtn").addEventListener("click", () => {
      stopTourPlayback();
      const stops = getActiveStops();
      if (!stops.length) return;
      state.tourIndex = (state.tourIndex + 1) % stops.length;
      focusTourStop(state.tourIndex);
    });
    document.getElementById("tourPlayBtn").addEventListener("click", toggleTourPlayback);
    document.getElementById("closePlaceSheet").addEventListener("click", () => {
      document.getElementById("placeSheet").classList.add("hidden");
    });
  }

  function applyMapStyle() {
    if (!leafletMap) return;
    if (tileBaseLayer) leafletMap.removeLayer(tileBaseLayer);
    if (tileRefLayer) leafletMap.removeLayer(tileRefLayer);

    const tilePane = leafletMap.getPane("tilePane");
    if (state.mapStyle === "minimal") {
      tilePane?.classList.add("minimal-tone");
      tileBaseLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
        attribution: "&copy; Esri · World Light Gray",
        maxZoom: 12,
      }).addTo(leafletMap);
      tileRefLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 12,
        opacity: 0.78,
      }).addTo(leafletMap);
    } else {
      tilePane?.classList.remove("minimal-tone");
      tileBaseLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}", {
        attribution: "&copy; Esri · National Geographic",
        maxZoom: 12,
      }).addTo(leafletMap);
      tileRefLayer = null;
    }
  }

  function getActiveJourneys() {
    return state.mapJourneyId === "all" ? journeys : journeys.filter((j) => j.id === state.mapJourneyId);
  }

  function getActiveStops() {
    const out = [];
    getActiveJourneys().forEach((j) => {
      j.stops.forEach((s, idx) => out.push({ ...s, journey: j, stopNum: idx + 1, totalInJourney: j.stops.length }));
    });
    return out;
  }

  function renderMapFeatures() {
    if (!mapOverlayGroup) return;
    mapOverlayGroup.clearLayers();
    const activeJ = getActiveJourneys();
    const stops = getActiveStops();

    if (state.mapShowArcs) {
      activeJ.forEach((j) => {
        for (let i = 0; i < j.stops.length - 1; i++) {
          const arc = makeCurvedArc([j.stops[i].lat, j.stops[i].lng], [j.stops[i + 1].lat, j.stops[i + 1].lng]);
          L.polyline(arc, {
            color: j.color,
            weight: activeJ.length === 1 ? 2.6 : 1.9,
            opacity: activeJ.length === 1 ? 0.85 : 0.62,
            dashArray: Math.abs(j.stops[i].lng - j.stops[i + 1].lng) > 25 ? "6 6" : null,
          }).addTo(mapOverlayGroup);
        }
      });
    }

    stops.forEach((st, idx) => {
      const isAct = idx === state.tourIndex;
      const badgeVal = state.mapJourneyId === "all" ? (st.people?.length || 1) : st.stopNum;
      const icon = L.divIcon({
        className: "",
        html: `<div class="map-cluster-pin ${isAct ? "active" : ""}" style="--pin-accent:${st.journey.color}">${badgeVal}</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      const m = L.marker([st.lat, st.lng], { icon, zIndexOffset: isAct ? 600 : 100 }).addTo(mapOverlayGroup);
      m.bindTooltip(`<strong>${esc(st.name)}</strong> · ${esc(st.year)}`, { direction: "top", offset: [0, -12] });
      m.on("click", () => {
        stopTourPlayback();
        focusTourStop(idx);
      });
    });

    if (state.tourIndex < 0) {
      document.getElementById("tourStepMeta").textContent = `${activeJ.length === 1 ? activeJ[0].name : "All 5 Journeys"} · ${stops.length} Stops`;
      document.getElementById("tourStepName").textContent = "Hover or press → for guided tour";
    }
  }

  function focusTourStop(idx) {
    const stops = getActiveStops();
    const st = stops[idx];
    if (!st) return;
    state.tourIndex = idx;
    renderMapFeatures();

    document.getElementById("tourStepMeta").textContent = `${st.journey.name} · Stop ${st.stopNum} of ${st.totalInJourney}`;
    document.getElementById("tourStepName").textContent = `${st.name} (${st.year})`;

    // Open sleek frosted-glass Place Sheet on right (like Tyler Beauchamp 00:35–00:37!)
    const sheet = document.getElementById("placeSheet");
    sheet.classList.remove("hidden");
    document.getElementById("placeSheetBadge").textContent = `${st.journey.name} · ${st.year}`;
    document.getElementById("placeSheetBody").innerHTML = `
      ${st.image ? `<img class="place-hero-img" src="${esc(st.image)}" alt="${esc(st.name)}" />` : ""}
      <h2 class="prof-name" style="margin-bottom:4px">${esc(st.name)}</h2>
      <div class="prof-sub" style="margin-bottom:14px">${esc(st.region)} · ${esc(st.year)} · ${(st.people || []).length} connected ancestors</div>
      <p class="prof-bio">${esc(st.desc)}</p>
      <div class="section-micro">People at this Place</div>
      ${(st.people || [])
        .filter((pid) => people[pid])
        .map((pid) => {
          const p = people[pid];
          return `
            <button class="rel-row" data-jump-tree-person="${pid}">
              <span>
                <span class="rel-row-name">${esc(p.name)}</span>
                <span class="rel-row-sub">${esc(p.relationSummary)}${shortYears(p) ? " · " + shortYears(p) : ""}</span>
              </span>
              <span style="color:var(--ink-3)">Tree →</span>
            </button>`;
        })
        .join("")}
    `;

    if (leafletMap) {
      leafletMap.flyTo([st.lat, st.lng], 6, { duration: 1.15 });
    }
  }

  function fitMapBounds() {
    if (!leafletMap) return;
    const stops = getActiveStops();
    if (!stops.length) return;
    const bounds = L.latLngBounds(stops.map((s) => [s.lat, s.lng]));
    leafletMap.fitBounds(bounds, { padding: [70, 70], maxZoom: 6 });
  }

  function toggleTourPlayback() {
    if (state.tourTimer) {
      stopTourPlayback();
      return;
    }
    const stops = getActiveStops();
    if (!stops.length) return;
    const btn = document.getElementById("tourPlayBtn");
    const cap = document.getElementById("mapTourCapsule");
    btn.textContent = "❚❚ Pause";
    btn.classList.add("playing");
    cap.classList.add("pinned");

    state.tourIndex = state.tourIndex < 0 ? 0 : (state.tourIndex + 1) % stops.length;
    focusTourStop(state.tourIndex);
    state.tourTimer = setInterval(() => {
      const list = getActiveStops();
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
    const cap = document.getElementById("mapTourCapsule");
    if (btn) {
      btn.textContent = "▶ Play";
      btn.classList.remove("playing");
    }
    cap?.classList.remove("pinned");
  }

  // =========================================================================
  // VIEW 4: ARTIFACTS GALLERY + OBSIDIAN DARK-MODE LIGHTBOX
  // =========================================================================
  function renderArtifactsView() {
    const gal = document.getElementById("artifactsGallery");
    const idx = document.getElementById("artifactsIndex");
    gal.classList.toggle("hidden", state.artView !== "gallery");
    idx.classList.toggle("hidden", state.artView !== "index");

    gal.innerHTML = artifacts
      .map(
        (a) => `
      <article class="art-plate" data-open-lightbox="${a.id}">
        <div class="art-plate-img-wrap">
          <img src="${esc(a.image)}" alt="${esc(a.title)}" loading="lazy" />
        </div>
        <div class="art-plate-meta">
          <div class="art-plate-kicker">
            <span>${esc(a.category)}</span>
            <span>${esc(a.era)}</span>
          </div>
          <h2 class="art-plate-title">${esc(a.title)}</h2>
          <p class="art-plate-sub">${esc(a.location)}</p>
        </div>
      </article>`
      )
      .join("");

    idx.innerHTML = artifacts
      .map(
        (a) => `
      <button class="art-idx-row" data-open-lightbox="${a.id}">
        <span style="font-family:var(--serif);color:var(--ink-3)">${esc(a.era)}</span>
        <span>
          <strong style="display:block;font-family:var(--serif);font-size:17px;font-weight:500;color:var(--ink)">${esc(a.title)}</strong>
          <span style="font-size:12.5px;color:var(--ink-3)">${esc(a.subtitle)}</span>
        </span>
        <span style="font-size:12px;color:var(--ink-3);text-align:right">${esc(a.category)}</span>
      </button>`
      )
      .join("");
  }

  function openLightbox(artifactId) {
    const i = artifacts.findIndex((a) => a.id === artifactId);
    state.lbIndex = i >= 0 ? i : 0;
    state.lbZoom = 1;
    document.getElementById("lightbox").classList.remove("hidden");
    renderLightbox();
  }

  function closeLightbox() {
    document.getElementById("lightbox").classList.add("hidden");
  }

  function renderLightbox() {
    const a = artifacts[state.lbIndex];
    if (!a) return;
    document.getElementById("lbCounter").textContent = `${String(state.lbIndex + 1).padStart(2, "0")} / ${String(artifacts.length).padStart(2, "0")}`;
    const img = document.getElementById("lbImage");
    img.src = a.image;
    img.alt = a.title;
    img.style.transform = `scale(${state.lbZoom})`;
    document.getElementById("lbZoomLabel").textContent = `${Math.round(state.lbZoom * 100)}%`;
    document.getElementById("lbTitle").textContent = a.title;
    document.getElementById("lbCaption").textContent = a.imageCaption || a.subtitle;

    const panel = document.getElementById("lbInfoPanel");
    panel.classList.toggle("hidden", !state.lbInfoOpen);
    document.getElementById("lbToggleInfo").classList.toggle("active", state.lbInfoOpen);

    document.getElementById("lbInfoBody").innerHTML = `
      <div class="lb-eyebrow">${esc(a.category)} · ${esc(a.era)}</div>
      <h3 class="lb-panel-title">${esc(a.title)}</h3>
      <p class="lb-panel-summary">${esc(a.summary)}</p>

      ${
        a.callouts && a.callouts.length
          ? `<div class="lb-eyebrow" style="margin-top:16px">Annotated Highlights</div>
             ${a.callouts
               .map(
                 (c, ci) => `
               <details class="lb-callout" ${ci === 0 ? "open" : ""}>
                 <summary>${esc(c.title)}</summary>
                 <p>${esc(c.detail)}</p>
               </details>`
               )
               .join("")}`
          : ""
      }

      ${
        a.links && a.links.length
          ? `<div class="lb-eyebrow" style="margin-top:20px">Museum &amp; Archive Records</div>
             ${a.links
               .map(
                 (l) => `<a class="lb-ext-link" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer"><span>${esc(l.label)}</span><span>↗</span></a>`
               )
               .join("")}`
          : ""
      }

      <div class="lb-eyebrow" style="margin-top:20px">Connected Ancestors</div>
      <div>
        ${(a.personIds || [])
          .filter((pid) => people[pid])
          .map((pid) => `<button class="lb-person-chip" data-lb-jump="${pid}">${esc(people[pid].name)} →</button>`)
          .join("")}
      </div>
    `;
  }

  function initLightboxControls() {
    document.getElementById("lbClose").addEventListener("click", closeLightbox);
    document.getElementById("lbPrev").addEventListener("click", () => {
      state.lbIndex = (state.lbIndex - 1 + artifacts.length) % artifacts.length;
      state.lbZoom = 1;
      renderLightbox();
    });
    document.getElementById("lbNext").addEventListener("click", () => {
      state.lbIndex = (state.lbIndex + 1) % artifacts.length;
      state.lbZoom = 1;
      renderLightbox();
    });
    document.getElementById("lbZoomIn").addEventListener("click", () => {
      state.lbZoom = Math.min(2.6, state.lbZoom + 0.25);
      renderLightbox();
    });
    document.getElementById("lbZoomOut").addEventListener("click", () => {
      state.lbZoom = Math.max(0.75, state.lbZoom - 0.25);
      renderLightbox();
    });
    document.getElementById("lbToggleInfo").addEventListener("click", () => {
      state.lbInfoOpen = !state.lbInfoOpen;
      renderLightbox();
    });
  }

  // =========================================================================
  // VIEW 5: SWISS-EDITORIAL TIMELINE
  // =========================================================================
  function renderTimelineView() {
    const items = timeline.filter((t) => state.tlBranch === "all" || t.branch === state.tlBranch || t.branch === "all");
    document.getElementById("timelineRows").innerHTML = items
      .map(
        (t) => `
      <article class="tl-row">
        <div class="tl-year">${esc(t.year)}</div>
        <div>
          <img class="tl-thumb" src="${esc(t.image)}" alt="${esc(t.title)}" ${t.artifactId ? `data-open-lightbox="${t.artifactId}"` : ""} loading="lazy" />
        </div>
        <div>
          <div class="tl-context">${esc(t.context || "")}</div>
          <h2 class="tl-title">${esc(t.title)}</h2>
          <p class="tl-text">${esc(t.text)}</p>
          <div>
            ${(t.people || [])
              .filter((pid) => people[pid])
              .map((pid) => `<button class="person-chip-light" data-jump-tree-person="${pid}"><span class="swatch-dot" style="background:${branchAccent(people[pid].branch)}"></span>${esc(people[pid].name)}</button>`)
              .join("")}
            ${t.artifactId ? `<button class="person-chip-light" data-open-lightbox="${t.artifactId}">Inspect Artifact ↗</button>` : ""}
          </div>
        </div>
      </article>`
      )
      .join("");
  }

  // =========================================================================
  // VIEW 6: ILLUSTRATED FAMILY CHRONICLE BOOK (with Custom SVG Mini-Maps)
  // =========================================================================
  function renderChapterMiniMapSVG(journeyId) {
    const j = journeys.find((x) => x.id === journeyId);
    if (!j) return "";
    const stops = j.stops;
    const W = 620, H = 135;
    const stepX = (W - 90) / Math.max(1, stops.length - 1);
    const pts = stops.map((s, i) => ({
      x: 45 + i * stepX,
      y: 62 + Math.sin(i * 1.15) * 18,
      name: s.name.split(",")[0],
      year: s.year,
    }));
    let pathD = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) {
      const mx = (pts[i - 1].x + pts[i].x) / 2;
      pathD += ` Q ${mx} ${Math.min(pts[i - 1].y, pts[i].y) - 18}, ${pts[i].x} ${pts[i].y}`;
    }
    return `
      <div class="chapter-minimap">
        <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(j.name)} route diagram">
          <path d="${pathD}" fill="none" stroke="${j.color}" stroke-width="1.8" stroke-dasharray="4 4" opacity="0.8" />
          ${pts
            .map(
              (pt, i) => `
            <circle cx="${pt.x}" cy="${pt.y}" r="4.5" fill="#FFFFFF" stroke="${j.color}" stroke-width="2" />
            <text x="${pt.x}" y="${i % 2 === 0 ? pt.y - 12 : pt.y + 18}" text-anchor="middle" fill="#1C1A17" font-family="Newsreader, Georgia, serif" font-size="11">${esc(truncate(pt.name, 14))}</text>
            <text x="${pt.x}" y="${i % 2 === 0 ? pt.y - 24 : pt.y + 30}" text-anchor="middle" fill="#8C857B" font-family="Inter, sans-serif" font-size="9">${esc(pt.year.split("–")[0])}</text>`
            )
            .join("")}
        </svg>
        <div style="text-align:center;font-family:var(--serif);font-style:italic;font-size:12.5px;color:var(--ink-3);margin-top:4px">
          ${esc(j.name)} (${esc(j.years)}) — <button class="path-step-btn" data-go-map-journey="${j.id}">Open interactive route on map →</button>
        </div>
      </div>`;
  }

  function renderChronicleView() {
    const rail = document.getElementById("chronicleRail");
    rail.innerHTML = chronicle
      .map((ch, i) => `<button class="rail-tick ${i === 0 ? "active" : ""}" data-jump-ch="${ch.id}" title="${esc(ch.title)}"></button>`)
      .join("");
    rail.querySelectorAll("[data-jump-ch]").forEach((b) =>
      b.addEventListener("click", () => document.getElementById(b.dataset.jumpCh)?.scrollIntoView({ behavior: "smooth" }))
    );

    const book = document.getElementById("chronicleBook");
    book.innerHTML = `
      <header class="book-cover-head">
        <div class="hero-kicker">An Illustrated Family Chronicle</div>
        <h1>Hanson, Albright, Parsons &amp; Tulk</h1>
        <p style="font-family:var(--serif);font-style:italic;font-size:17px;color:var(--ink-3);margin:0">Four centuries of verified lives across Norway, England, Germany, Newfoundland &amp; America</p>
      </header>
      ${chronicle
        .map(
          (ch) => `
        <section class="book-chapter" id="${ch.id}">
          <div class="chapter-kicker">${esc(ch.number)} · ${esc(ch.span)}</div>
          <h2 class="chapter-title">${esc(ch.title)}</h2>
          <p class="chapter-sub">${esc(ch.subtitle)}</p>
          <figure class="book-figure">
            <img src="${esc(ch.heroImage)}" alt="${esc(ch.title)}" loading="lazy" />
            <figcaption>${esc(ch.heroCaption)}</figcaption>
          </figure>
          ${ch.blocks
            .map((b) => {
              if (b.type === "p") return `<p class="book-p">${esc(b.text)}</p>`;
              if (b.type === "quote") return `<blockquote class="book-quote"><p>“${esc(b.text)}”</p><cite>— ${esc(b.cite)}</cite></blockquote>`;
              if (b.type === "figure") return `<figure class="book-figure"><img src="${esc(b.image)}" alt="" loading="lazy" /><figcaption>${esc(b.caption)}</figcaption></figure>`;
              return "";
            })
            .join("")}
          ${renderChapterMiniMapSVG(ch.mapType)}
          <div class="chapter-people-bar">
            <div class="section-micro" style="margin-top:0">Ancestors in ${esc(ch.number)}</div>
            <div>
              ${ch.featuredPeople
                .filter((pid) => people[pid])
                .map((pid) => `<button class="person-chip-light" data-jump-tree-person="${pid}">${esc(people[pid].name)}</button>`)
                .join("")}
            </div>
          </div>
        </section>`
        )
        .join("")}
    `;
  }

  // =========================================================================
  // SPOTLIGHT COMMAND PALETTE (⌘K)
  // =========================================================================
  function buildSearchIndex() {
    const items = [];
    Object.values(people).forEach((p) => {
      items.push({
        type: "Ancestor",
        id: p.id,
        title: p.name + (p.nick ? ` “${p.nick}”` : ""),
        sub: `${p.relationSummary}${shortYears(p) ? " · " + shortYears(p) : ""}${p.birthPlace ? " · " + p.birthPlace : ""}`,
        hay: `${p.name} ${p.nick} ${p.birthPlace} ${p.deathPlace} ${p.note} ${p.occu}`.toLowerCase(),
      });
    });
    artifacts.forEach((a) => {
      items.push({
        type: "Artifact",
        id: a.id,
        title: a.title,
        sub: `${a.category} · ${a.era} · ${a.location}`,
        hay: `${a.title} ${a.subtitle} ${a.location} ${a.summary}`.toLowerCase(),
      });
    });
    journeys.forEach((j) => {
      j.stops.forEach((s, idx) => {
        items.push({
          type: "Place",
          id: `${j.id}:${idx}`,
          title: s.name,
          sub: `${j.name} · ${s.year}`,
          hay: `${s.name} ${s.region} ${s.desc} ${j.name}`.toLowerCase(),
        });
      });
    });
    chronicle.forEach((ch) => {
      items.push({
        type: "Chapter",
        id: ch.id,
        title: `${ch.number}: ${ch.title}`,
        sub: ch.subtitle,
        hay: `${ch.title} ${ch.subtitle}`.toLowerCase(),
      });
    });
    return items;
  }

  const SEARCH_INDEX = buildSearchIndex();

  function openCmdPalette() {
    state.cmdOpen = true;
    const ov = document.getElementById("cmdOverlay");
    ov.classList.remove("hidden");
    const inp = document.getElementById("cmdInput");
    inp.value = "";
    inp.focus();
    updateCmdResults("");
  }

  function closeCmdPalette() {
    state.cmdOpen = false;
    document.getElementById("cmdOverlay").classList.add("hidden");
  }

  function updateCmdResults(q) {
    const term = q.trim().toLowerCase();
    const matches = term
      ? SEARCH_INDEX.filter((it) => it.hay.includes(term)).slice(0, 18)
      : [
          ...["I48", "I30", "I9", "I55", "I63", "I100", "I125", "I136"].map((id) => SEARCH_INDEX.find((x) => x.type === "Ancestor" && x.id === id)).filter(Boolean),
          ...SEARCH_INDEX.filter((x) => x.type === "Artifact").slice(0, 4),
        ];
    state.cmdMatches = matches;
    state.cmdSelected = 0;
    renderCmdMatches();
  }

  function renderCmdMatches() {
    const host = document.getElementById("cmdResults");
    if (!state.cmdMatches.length) {
      host.innerHTML = `<div style="padding:20px;text-align:center;color:var(--ink-3)">No matching ancestors, places, or artifacts.</div>`;
      return;
    }
    host.innerHTML = state.cmdMatches
      .map(
        (m, i) => `
      <button class="cmd-row ${i === state.cmdSelected ? "selected" : ""}" data-cmd-idx="${i}">
        <span>
          <span class="cmd-row-title" style="display:block">${esc(m.title)}</span>
          <span class="cmd-row-sub">${esc(truncate(m.sub, 68))}</span>
        </span>
        <span class="cmd-tag">${esc(m.type)}</span>
      </button>`
      )
      .join("");
  }

  function executeCmdMatch(m) {
    if (!m) return;
    closeCmdPalette();
    if (m.type === "Ancestor") {
      state.treeBranch = "all";
      state.treeHighlight = null;
      navigate("tree", { personId: m.id });
    } else if (m.type === "Artifact") {
      openLightbox(m.id);
    } else if (m.type === "Place") {
      const [jid, idx] = m.id.split(":");
      state.mapJourneyId = jid;
      navigate("map");
      setTimeout(() => focusTourStop(Number(idx)), 120);
    } else if (m.type === "Chapter") {
      navigate("chronicle", { chapterId: m.id });
    }
  }

  // =========================================================================
  // GLOBAL EVENTS & BOOT
  // =========================================================================
  function initGlobalEvents() {
    document.addEventListener("click", (e) => {
      const nav = e.target.closest("[data-nav]");
      if (nav) {
        e.preventDefault();
        navigate(nav.dataset.nav);
        return;
      }
      const go = e.target.closest("[data-go]");
      if (go) {
        navigate(go.dataset.go);
        return;
      }
      const op = e.target.closest("[data-open-person]");
      if (op) {
        const pid = op.dataset.openPerson;
        openProfileSheet(pid, { centerInTree: state.view === "tree" });
        if (state.view === "tree") renderTreeView();
        return;
      }
      const jtp = e.target.closest("[data-jump-tree-person]");
      if (jtp) {
        state.treeBranch = "all";
        state.treeHighlight = null;
        navigate("tree", { personId: jtp.dataset.jumpTreePerson });
        return;
      }
      const olb = e.target.closest("[data-open-lightbox]");
      if (olb) {
        openLightbox(olb.dataset.openLightbox);
        return;
      }
      const lbj = e.target.closest("[data-lb-jump]");
      if (lbj) {
        closeLightbox();
        state.treeBranch = "all";
        state.treeHighlight = null;
        navigate("tree", { personId: lbj.dataset.lbJump });
        return;
      }
      const gmj = e.target.closest("[data-go-map-journey]");
      if (gmj) {
        navigate("map", { journeyId: gmj.dataset.goMapJourney });
        return;
      }
      const cmdRow = e.target.closest("[data-cmd-idx]");
      if (cmdRow) {
        executeCmdMatch(state.cmdMatches[Number(cmdRow.dataset.cmdIdx)]);
        return;
      }
    });

    // Profile sheet controls
    document.getElementById("closeProfileSheet").addEventListener("click", closeProfileSheet);
    document.getElementById("profileShowInTree").addEventListener("click", () => {
      if (!state.selectedPersonId) return;
      if (state.view !== "tree") {
        navigate("tree", { personId: state.selectedPersonId });
      } else {
        if (state.treeMode === "list") {
          state.treeMode = "fan";
          renderContextualChrome();
          renderTreeView();
        }
        centerTreeOnPerson(state.selectedPersonId);
      }
    });

    // Search Palette controls
    document.getElementById("openSearchBtn").addEventListener("click", openCmdPalette);
    document.getElementById("cmdClose").addEventListener("click", closeCmdPalette);
    document.getElementById("cmdOverlay").addEventListener("click", (e) => {
      if (e.target.id === "cmdOverlay") closeCmdPalette();
    });
    document.getElementById("cmdInput").addEventListener("input", (e) => updateCmdResults(e.target.value));

    // Keyboard shortcuts (⌘K, Escape, Lightbox arrows, Command Palette arrows)
    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        state.cmdOpen ? closeCmdPalette() : openCmdPalette();
        return;
      }
      if (state.cmdOpen) {
        if (e.key === "Escape") closeCmdPalette();
        else if (e.key === "ArrowDown") {
          e.preventDefault();
          state.cmdSelected = (state.cmdSelected + 1) % Math.max(1, state.cmdMatches.length);
          renderCmdMatches();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          state.cmdSelected = (state.cmdSelected - 1 + state.cmdMatches.length) % Math.max(1, state.cmdMatches.length);
          renderCmdMatches();
        } else if (e.key === "Enter") {
          e.preventDefault();
          executeCmdMatch(state.cmdMatches[state.cmdSelected]);
        }
        return;
      }
      const lbOpen = !document.getElementById("lightbox").classList.contains("hidden");
      if (lbOpen) {
        if (e.key === "Escape") closeLightbox();
        else if (e.key === "ArrowRight") document.getElementById("lbNext").click();
        else if (e.key === "ArrowLeft") document.getElementById("lbPrev").click();
        return;
      }
      if (e.key === "Escape") {
        closeProfileSheet();
        document.getElementById("placeSheet").classList.add("hidden");
      }
    });

    window.addEventListener("hashchange", () => {
      const h = (window.location.hash || "#home").replace("#", "");
      if (h !== state.view) navigate(h);
    });

    window.addEventListener("resize", () => {
      if (state.view === "home" && state.homeMode === "atlas") startHomeAtlas();
    });
  }

  // Boot!
  renderHomeBranchPills();
  initTreeInteractions();
  initLightboxControls();
  initGlobalEvents();

  const initial = (window.location.hash || "#home").replace("#", "");
  navigate(initial || "home");
})();
