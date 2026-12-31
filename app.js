/* ==========================================================================
   Family Archive V2 — Full-Screen Interactive Application
   Living Migration Atlas · Radial Fan Chart · Full-Bleed Map · Dark Lightbox · Timeline · Chronicle
   ========================================================================== */

(function () {
  const DATA = window.FAMILY_DATA;
  if (!DATA) return;

  const { meta, branches, genLabels, genOrder, fanSlots, people, families, sources, artifacts, journeys, heatmapPlaces = [], timeline, chronicle, dedication, discoveries, wikiArticles = [], auditSummary } = DATA;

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
  const wikiBySlug = Object.fromEntries(wikiArticles.map((w) => [w.slug, w]));
  const wikiByPersonId = Object.fromEntries(wikiArticles.filter((w) => w.personId).map((w) => [w.personId, w]));

  // Application State
  const state = {
    view: "home",
    lastStoryView: "discoveries",
    lastArchiveView: "wiki",
    // Home atlas animation
    homeHoverBranch: null,
    homeAnimFrame: null,
    homePaused: false,
    homeElapsed: 0,
    homeStyle: "minimal", // "minimal" | "atlas"
    // Tree state
    treeMode: "fan", // "fan" | "pedigree" | "list"
    treeMaxGen: 13,
    treeBranch: "all",
    treeHighlight: null, // null | "mayflower" | "nl" | "artifacts"
    pedRoot: "I1", // Grandparent focus in Left-to-Right Collapsible Pedigree
    pedExpandAll: false,
    pedExpandedKeys: new Set(),
    selectedPersonId: null,
    profileTab: "story",
    zoom: 0.9,
    tx: 0,
    ty: 0,
    // Map state
    mapMode: "journeys", // "journeys" | "heatmap"
    mapJourneyId: "all",
    mapStyle: "minimal", // "minimal" | "atlas" | "dark"
    mapShowArcs: true,
    heatBranch: "all",
    heatEra: "all", // "all" | "pre1800" | "1800s" | "1900s"
    selectedHeatId: null,
    tourIndex: -1,
    tourTimer: null,
    // Artifacts state
    artView: "gallery", // "gallery" | "index"
    artFilter: "all", // "all" | "artifact" | "record"
    lbIndex: 0,
    // Wiki state
    wikiSlug: null,
    wikiViewMode: "featured", // "featured" | "index"
    wikiKind: "all", // "all" | "bio" | "event"
    wikiBranch: "all",
    wikiQuery: "",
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
  // Subtle GoatCounter SPA hash-view tracker (skips initial load to avoid double-counting)
  let _lastTrackedView = null;
  function trackView(view) {
    if (_lastTrackedView === null) {
      _lastTrackedView = view;
      return;
    }
    if (view === _lastTrackedView) return;
    _lastTrackedView = view;
    if (window.goatcounter && typeof window.goatcounter.count === "function") {
      const label = view.charAt(0).toUpperCase() + view.slice(1);
      window.goatcounter.count({
        path: `${location.pathname}#${view}`,
        title: `Hanson · Parsons Archive — ${label}`,
      });
    }
  }

  function navigate(view, opts = {}) {
    if (typeof view === "string" && view.startsWith("wiki/")) {
      opts = { ...opts, wikiSlug: view.slice(5) };
      view = "wiki";
    }
    if (view === "stories") view = state.lastStoryView || "discoveries";
    if (view === "archive") view = state.lastArchiveView || "wiki";
    const storyViews = ["discoveries", "chronicle", "timeline"];
    const archiveViews = ["wiki", "artifacts"];
    const valid = ["home", "discoveries", "tree", "map", "artifacts", "timeline", "chronicle", "wiki"];
    if (!valid.includes(view)) view = "home";
    state.view = view;
    if (storyViews.includes(view)) state.lastStoryView = view;
    if (archiveViews.includes(view)) state.lastArchiveView = view;
    if (view === "wiki") {
      state.wikiSlug = opts.wikiSlug && wikiBySlug[opts.wikiSlug] ? opts.wikiSlug : null;
    }
    trackView(view === "wiki" && state.wikiSlug ? `wiki/${state.wikiSlug}` : view);
    stopTourPlayback();
    hideTooltip();

    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
    const activeDock = storyViews.includes(view)
      ? "stories"
      : archiveViews.includes(view)
      ? "archive"
      : view;
    document.querySelectorAll(".dock-item").forEach((d) => d.classList.toggle("active", d.dataset.nav === activeDock));
    document.getElementById("openConnectBtn")?.classList.toggle("hidden", view !== "tree");

    const targetHash = view === "wiki" && state.wikiSlug ? `#wiki/${state.wikiSlug}` : `#${view}`;
    if (window.location.hash !== targetHash) {
      history.replaceState(null, "", targetHash);
    }

    // Close place sheet when leaving map
    if (view !== "map") {
      document.getElementById("placeSheet").classList.add("hidden");
    }

    // Stop home animation when leaving home
    if (view !== "home" && state.homeAnimFrame) {
      cancelAnimationFrame(state.homeAnimFrame);
      state.homeAnimFrame = null;
    }

    renderContextualChrome();

    if (view === "home") {
      closeProfileSheet();
      startHomeAtlas();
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
    } else if (view === "discoveries") {
      closeProfileSheet();
      renderDiscoveriesView();
      if (opts.discoveryId) {
        setTimeout(() => document.getElementById(opts.discoveryId)?.scrollIntoView({ behavior: "smooth" }), 50);
      }
    } else if (view === "wiki") {
      closeProfileSheet();
      renderWikiView();
      const el = document.getElementById("view-wiki");
      if (el) el.scrollTop = 0;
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
        <div class="glass-pill ctrl-pill">
          <button class="ctrl-btn ${state.homeStyle === "minimal" ? "active" : ""}" data-home-style="minimal">Minimal</button>
          <button class="ctrl-btn ${state.homeStyle === "atlas" ? "active" : ""}" data-home-style="atlas">Atlas</button>
          <span class="ctrl-sep"></span>
          <button class="ctrl-btn" id="homeResetViewBtn" title="Reset map view">⊡</button>
        </div>`;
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

      // Bottom-right floating tree controls
      const pedRoots = [
        { id: "I1", label: "Jim" },
        { id: "I2", label: "Virginia" },
        { id: "I3", label: "Graeson" },
        { id: "I4", label: "Lorraine" },
      ];
      br.classList.remove("hidden");
      br.innerHTML = `
        ${
          state.treeMode === "fan"
            ? `<div class="glass-pill ctrl-pill">
                <button class="ctrl-btn ${state.treeMaxGen === 7 ? "active" : ""}" data-gen-cap="7">7 gen</button>
                <button class="ctrl-btn ${state.treeMaxGen === 10 ? "active" : ""}" data-gen-cap="10">10 gen</button>
                <button class="ctrl-btn ${state.treeMaxGen === 13 ? "active" : ""}" data-gen-cap="13">13 gen</button>
              </div>`
            : state.treeMode === "pedigree"
            ? `<div class="glass-pill ctrl-pill">
                ${pedRoots
                  .map(
                    (r) => `<button class="ctrl-btn ${state.pedRoot === r.id ? "active" : ""}" data-ped-root="${r.id}">${r.label}</button>`
                  )
                  .join("")}
                <span class="ctrl-sep"></span>
                <button class="ctrl-btn ${state.pedExpandAll ? "active" : ""}" id="pedExpandToggle">${state.pedExpandAll ? "4 Gen" : "Expand All"}</button>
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
                <span class="ctrl-sep"></span>
                <button class="ctrl-btn" id="treePrintBtn" title="Print keepsake poster">⎙</button>
              </div>`
            : ""
        }`;

      // Wire tree chrome events
      const branchToRoot = { hanson: "I1", albright: "I2", parsons: "I3", tulk: "I4" };
      tc.querySelectorAll("[data-tree-branch-filter]").forEach((b) =>
        b.addEventListener("click", () => {
          state.treeBranch = b.dataset.treeBranchFilter;
          state.treeHighlight = null;
          if (branchToRoot[state.treeBranch]) {
            state.pedRoot = branchToRoot[state.treeBranch];
          }
          renderContextualChrome();
          renderTreeView();
          if (state.treeMode === "pedigree") setTimeout(fitTreeCanvas, 25);
        })
      );
      tc.querySelectorAll("[data-tree-hl]").forEach((b) =>
        b.addEventListener("click", () => {
          const hl = b.dataset.treeHl;
          state.treeHighlight = state.treeHighlight === hl ? null : hl;
          if (state.treeHighlight === "mayflower") {
            state.treeBranch = "all";
            state.pedRoot = "I3";
          } else if (state.treeHighlight === "nl") {
            state.pedRoot = "I4";
          }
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
      br.querySelectorAll("[data-ped-root]").forEach((b) =>
        b.addEventListener("click", () => {
          state.pedRoot = b.dataset.pedRoot;
          state.treeBranch = "all";
          state.pedExpandedKeys = new Set();
          renderContextualChrome();
          renderTreeView();
          setTimeout(fitTreeCanvas, 25);
        })
      );
      document.getElementById("pedExpandToggle")?.addEventListener("click", () => {
        state.pedExpandAll = !state.pedExpandAll;
        if (!state.pedExpandAll) state.pedExpandedKeys = new Set();
        renderContextualChrome();
        renderTreeView();
        setTimeout(fitTreeCanvas, 25);
      });
      br.querySelectorAll("[data-tree-mode]").forEach((b) =>
        b.addEventListener("click", () => {
          state.treeMode = b.dataset.treeMode;
          if (state.treeMode === "pedigree" && branchToRoot[state.treeBranch]) {
            state.pedRoot = branchToRoot[state.treeBranch];
          }
          renderContextualChrome();
          renderTreeView();
          if (state.treeMode !== "list") setTimeout(fitTreeCanvas, 30);
        })
      );
      document.getElementById("treeZoomIn")?.addEventListener("click", () => zoomTreeBy(1.22));
      document.getElementById("treeZoomOut")?.addEventListener("click", () => zoomTreeBy(1 / 1.22));
      document.getElementById("treeFitBtn")?.addEventListener("click", fitTreeCanvas);
      document.getElementById("treePrintBtn")?.addEventListener("click", () => {
        fitTreeCanvas();
        setTimeout(() => window.print(), 120);
      });
    } else if (state.view === "map") {
      tc.classList.remove("hidden");
      const isHeat = state.mapMode === "heatmap";
      if (!isHeat) {
        tc.innerHTML = `
          <div class="glass-pill ctrl-pill">
            <button class="ctrl-btn active" data-map-mode="journeys">Journeys</button>
            <button class="ctrl-btn" data-map-mode="heatmap">Heatmap</button>
            <span class="ctrl-sep"></span>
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
      } else {
        tc.innerHTML = `
          <div class="glass-pill ctrl-pill">
            <button class="ctrl-btn" data-map-mode="journeys">Journeys</button>
            <button class="ctrl-btn active" data-map-mode="heatmap">Heatmap</button>
            <span class="ctrl-sep"></span>
            ${["all", "hanson", "albright", "parsons", "tulk"]
              .map(
                (k) =>
                  `<button class="ctrl-btn ${state.heatBranch === k ? "active" : ""}" data-heat-branch="${k}">${
                    k === "all" ? "All" : `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${branchAccent(k)};margin-right:4px"></span>${esc(branches[k].short.split(" · ")[0])}`
                  }</button>`
              )
              .join("")}
            <span class="ctrl-sep"></span>
            <button class="ctrl-btn ${state.heatEra === "all" ? "active" : ""}" data-heat-era="all">All Eras</button>
            <button class="ctrl-btn ${state.heatEra === "pre1800" ? "active" : ""}" data-heat-era="pre1800">1600–1799</button>
            <button class="ctrl-btn ${state.heatEra === "1800s" ? "active" : ""}" data-heat-era="1800s">1800–1879</button>
            <button class="ctrl-btn ${state.heatEra === "1900s" ? "active" : ""}" data-heat-era="1900s">1880+</button>
          </div>`;
        br.classList.remove("hidden");
        br.innerHTML = `
          <div class="glass-pill ctrl-pill">
            <button class="ctrl-btn ${state.mapStyle === "minimal" ? "active" : ""}" data-map-style="minimal">Minimal</button>
            <button class="ctrl-btn ${state.mapStyle === "atlas" ? "active" : ""}" data-map-style="atlas">Atlas</button>
          </div>
          <div class="glass-pill ctrl-pill">
            <button class="ctrl-btn" id="mapZoomOut">−</button>
            <button class="ctrl-btn" id="mapZoomIn">+</button>
            <button class="ctrl-btn" id="mapFitBtn" title="Fit all locations">⊡</button>
          </div>`;
      }

      tc.querySelectorAll("[data-map-mode]").forEach((b) =>
        b.addEventListener("click", () => {
          const nextMode = b.dataset.mapMode;
          if (state.mapMode === nextMode) return;
          stopTourPlayback();
          state.mapMode = nextMode;
          state.selectedHeatId = null;
          state.tourIndex = -1;
          document.getElementById("placeSheet").classList.add("hidden");
          renderContextualChrome();
          renderMapFeatures();
          fitMapBounds();
        })
      );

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
      tc.querySelectorAll("[data-heat-branch]").forEach((b) =>
        b.addEventListener("click", () => {
          state.heatBranch = b.dataset.heatBranch;
          state.selectedHeatId = null;
          document.getElementById("placeSheet").classList.add("hidden");
          renderContextualChrome();
          renderMapFeatures();
        })
      );
      tc.querySelectorAll("[data-heat-era]").forEach((b) =>
        b.addEventListener("click", () => {
          state.heatEra = b.dataset.heatEra;
          state.selectedHeatId = null;
          document.getElementById("placeSheet").classList.add("hidden");
          renderContextualChrome();
          renderMapFeatures();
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
    } else if (["discoveries", "chronicle", "timeline"].includes(state.view)) {
      tc.classList.remove("hidden");
      tc.innerHTML = `
        <div class="glass-pill ctrl-pill">
          <button class="ctrl-btn ${state.view === "discoveries" ? "active" : ""}" data-switch-view="discoveries">Discoveries (${(discoveries || []).length})</button>
          <button class="ctrl-btn ${state.view === "chronicle" ? "active" : ""}" data-switch-view="chronicle">Chronicle</button>
          <button class="ctrl-btn ${state.view === "timeline" ? "active" : ""}" data-switch-view="timeline">Timeline</button>
        </div>`;
      tc.querySelectorAll("[data-switch-view]").forEach((b) =>
        b.addEventListener("click", () => navigate(b.dataset.switchView))
      );
      if (state.view === "chronicle") {
        br.classList.remove("hidden");
        br.innerHTML = `
          <div class="glass-pill ctrl-pill">
            <button class="ctrl-btn" id="chroniclePrintBtn" title="Print keepsake booklet">⎙ Print Booklet</button>
          </div>`;
        document.getElementById("chroniclePrintBtn")?.addEventListener("click", () => window.print());
      } else if (state.view === "discoveries") {
        br.classList.remove("hidden");
        br.innerHTML = `
          <div class="glass-pill ctrl-pill">
            <button class="ctrl-btn" id="discPrintBtn" title="Print discoveries booklet">⎙ Print Highlights</button>
          </div>`;
        document.getElementById("discPrintBtn")?.addEventListener("click", () => window.print());
      }
    } else if (["wiki", "artifacts"].includes(state.view)) {
      tc.classList.remove("hidden");
      tc.innerHTML = `
        <div class="glass-pill ctrl-pill">
          <button class="ctrl-btn ${state.view === "wiki" ? "active" : ""}" data-switch-view="wiki">Wiki (${wikiArticles.length})</button>
          <button class="ctrl-btn ${state.view === "artifacts" ? "active" : ""}" data-switch-view="artifacts">Artifacts &amp; Scans (${artifacts.length})</button>
        </div>`;
      tc.querySelectorAll("[data-switch-view]").forEach((b) =>
        b.addEventListener("click", () => navigate(b.dataset.switchView))
      );
    }
  }

  // =========================================================================
  // VIEW 1: LIVING MIGRATION ATLAS (REAL LEAFLET MAP + SUB-PIXEL SMOOTH ARCS)
  // =========================================================================
  function ensureHomeMapInitialized() {
    if (homeMapInitialized || typeof L === "undefined") return;
    homeLeafletMap = L.map("homeMap", {
      center: [48, -48],
      zoom: 3,
      minZoom: 1,
      maxZoom: 10,
      zoomSnap: 0.25,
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
    if (window.innerWidth <= 768) {
      // On mobile portrait, reserve bottom half for the hero card so America, Atlantic arcs & Europe appear cleanly in the open top half (not Greenland!)
      const heroEl = document.querySelector(".home-hero-card");
      const heroH = heroEl ? heroEl.getBoundingClientRect().height : Math.round(window.innerHeight * 0.42);
      const padBottom = Math.min(window.innerHeight * 0.58, heroH + 118);
      homeLeafletMap.fitBounds(
        [
          [32, -108],
          [60, 14],
        ],
        { paddingTopLeft: [10, 104], paddingBottomRight: [10, Math.round(padBottom)] }
      );
      return;
    }
    // Desktop: frame North America, Newfoundland, UK, Netherlands, Germany & Norway crisply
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

    // Precompute high-density arc-length-parameterized paths for silky constant-velocity 60fps glide
    const precomputed = journeys.map((j) => {
      const stops = j.stops.filter((s) => s.lng < 30 || j.id !== "mayflower");
      const pts = [];
      const stopT = [0];
      const cumLen = [0];
      for (let i = 0; i < stops.length - 1; i++) {
        const seg = makeCurvedArc([stops[i].lat, stops[i].lng], [stops[i + 1].lat, stops[i + 1].lng], 96);
        for (let k = i === 0 ? 0 : 1; k < seg.length; k++) {
          const prev = pts.length ? pts[pts.length - 1] : seg[0];
          const cur = seg[k];
          if (pts.length) {
            cumLen.push(cumLen[cumLen.length - 1] + Math.hypot(cur[0] - prev[0], cur[1] - prev[1]));
          }
          pts.push(cur);
        }
        stopT.push(cumLen[cumLen.length - 1]);
      }
      const totalLen = Math.max(0.0001, cumLen[cumLen.length - 1]);
      const normLen = cumLen.map((v) => v / totalLen);
      const normStopT = stopT.map((v) => v / totalLen);
      return { journey: j, stops, pts, normLen, normStopT };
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
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      if (!state.homePaused) state.homeElapsed += dt;

      const W = window.innerWidth;
      const H = window.innerHeight;
      ctx.clearRect(0, 0, W, H);

      // 20-second loop: 0..0.80 smooth trace, 0.80..0.93 hold completed routes, 0.93..1.0 gentle fade before replay
      const cycle = (state.homeElapsed % 20) / 20;
      const rawProg = Math.min(1, cycle / 0.80);
      // Smooth sine ease-in-out for organic gliding motion
      const prog = rawProg < 1 ? 0.5 - 0.5 * Math.cos(Math.PI * rawProg) : 1;
      const cycleFade = cycle > 0.93 ? Math.max(0, 1 - (cycle - 0.93) / 0.07) : cycle < 0.03 ? cycle / 0.03 : 1;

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

      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // Draw sub-pixel interpolated glowing migration trajectories over real Leaflet coastlines
      precomputed.forEach(({ journey: j, stops, pts, normLen, normStopT }, jIdx) => {
        const dimmed = state.homeHoverBranch && j.branch !== state.homeHoverBranch;
        const focused = state.homeHoverBranch && j.branch === state.homeHoverBranch;
        const fadeMul = focused ? 1 : cycleFade;
        const jProg = focused ? 1 : Math.max(0, Math.min(1, (prog - jIdx * 0.03) / 0.86));
        if (jProg <= 0.001) return;

        // Find exact sub-pixel head position along arc-length parameterized points
        let hi = 1;
        while (hi < normLen.length - 1 && normLen[hi] < jProg) hi++;
        const lo = hi - 1;
        const span = Math.max(1e-6, normLen[hi] - normLen[lo]);
        const frac = Math.max(0, Math.min(1, (jProg - normLen[lo]) / span));

        const [xLo, yLo] = project(pts[lo][0], pts[lo][1]);
        const [xHi, yHi] = project(pts[hi][0], pts[hi][1]);
        const hx = xLo + (xHi - xLo) * frac;
        const hy = yLo + (yHi - yLo) * frac;

        // Build smooth projected path once per journey
        const buildPath = () => {
          ctx.beginPath();
          for (let k = 0; k <= lo; k++) {
            const [x, y] = project(pts[k][0], pts[k][1]);
            if (k === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.lineTo(hx, hy);
        };

        // Soft outer luminous halo
        buildPath();
        ctx.strokeStyle = j.color;
        ctx.globalAlpha = (dimmed ? 0.05 : focused ? 0.28 : 0.17) * fadeMul;
        ctx.lineWidth = focused ? 8 : 5.5;
        ctx.stroke();

        // Crisp silk core trajectory
        buildPath();
        ctx.strokeStyle = j.color;
        ctx.globalAlpha = (dimmed ? 0.14 : focused ? 1 : 0.84) * fadeMul;
        ctx.lineWidth = focused ? 3 : 2.2;
        ctx.stroke();

        // Silky sub-pixel glowing traveling pulse head
        if (jProg < 0.998 && !dimmed) {
          const grad = ctx.createRadialGradient(hx, hy, 1, hx, hy, 14);
          grad.addColorStop(0, j.color);
          grad.addColorStop(1, "rgba(255,255,255,0)");
          ctx.globalAlpha = 0.72 * fadeMul;
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(hx, hy, 14, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = fadeMul;
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = j.color;
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        // Crisp node markers & selective pill labels
        stops.forEach((st, sIdx) => {
          const arrival = normStopT[sIdx];
          if (jProg < arrival - 0.01) return;
          const nodePop = Math.min(1, (jProg - (arrival - 0.01)) / 0.05);
          const [sx, sy] = project(st.lat, st.lng);
          const isEnd = sIdx === 0 || sIdx === stops.length - 1;
          ctx.globalAlpha = (dimmed ? 0.15 : 0.96) * nodePop * fadeMul;
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(sx, sy, (focused ? 5 : isEnd ? 4.4 : 3.2) * (0.7 + 0.3 * nodePop), 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = j.color;
          ctx.lineWidth = 2.1;
          ctx.stroke();

          if (!dimmed && (focused || isEnd)) {
            drawPillLabel(st.name.split(",")[0], sx, sy, j.color, (focused ? 0.96 : 0.84) * nodePop * fadeMul);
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

    const cx = 1600;
    const cy = 1600;
    const totalSpanDeg = 360;
    const startDeg = -180;
    const quadSpan = totalSpanDeg / 4; // 90 deg full-circle quadrant per grandparent

    // Generous radial ring depths so names & portrait medallions have clean breathing room
    const ringWidths = [124, 104, 118, 114, 112, 110, 108, 106, 104, 104, 102, 102, 102];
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

    // Subtle full-circle concentric generation guide rings behind wedges
    for (let g = 1; g <= maxG; g++) {
      bg.appendChild(el("circle", { cx, cy, r: radii[g], fill: "none", stroke: "rgba(28,26,23,0.04)", "stroke-width": "1" }));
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

      if (slot.gen === 0) {
        // Ring 0 (Grandparents): Full-circle upright Portrait Medallion + Name + Years
        const isBottom = Math.abs(midA) > 90;
        const rot = isBottom ? midA + 180 : midA;
        const avatarR = 23;
        const [ax, ay] = polar(r1 + 34, midA);
        const avClipId = `av-clip-${itemIdx}`;
        const avCp = el("clipPath", { id: avClipId });
        avCp.appendChild(el("circle", { cx: ax.toFixed(2), cy: ay.toFixed(2), r: String(avatarR) }));
        defs.appendChild(avCp);

        const avGroup = el("g", {});
        avGroup.appendChild(
          el("circle", {
            cx: ax.toFixed(2),
            cy: ay.toFixed(2),
            r: String(avatarR + 1.8),
            fill: selected ? "rgba(255,255,255,0.14)" : "#FFFFFF",
            stroke: selected ? "rgba(255,255,255,0.65)" : branchAccent(slot.branch),
            "stroke-width": "2",
          })
        );
        if (p.portrait) {
          const imgEl = el("image", {
            href: p.portrait,
            x: (ax - avatarR).toFixed(2),
            y: (ay - avatarR).toFixed(2),
            width: String(avatarR * 2),
            height: String(avatarR * 2),
            preserveAspectRatio: "xMidYMid slice",
            "clip-path": `url(#${avClipId})`,
          });
          avGroup.appendChild(imgEl);
        } else {
          const mono = el("text", {
            x: ax.toFixed(2),
            y: (ay + 5).toFixed(2),
            "text-anchor": "middle",
            fill: selected ? "#FFFFFF" : branchAccent(slot.branch),
            "font-family": "Newsreader, Georgia, serif",
            "font-size": "14.5",
            "font-weight": "600",
          });
          mono.textContent = initials(p.name);
          avGroup.appendChild(mono);
        }
        labelGroup.appendChild(avGroup);

        // Keep Name cleanly ABOVE Years on both top and bottom halves of the 360° circle
        const nameR = isBottom ? r1 + 78 : r1 + 94;
        const yrsR = isBottom ? r1 + 96 : r1 + 76;
        const [tx, ty] = polar(nameR, midA);
        const nameSize = 16;
        const maxCh = Math.max(14, Math.floor((arcSpanPx * 0.88) / (nameSize * 0.52)));
        const lbl = el("text", {
          x: tx.toFixed(2),
          y: ty.toFixed(2),
          "text-anchor": "middle",
          "dominant-baseline": "central",
          transform: `rotate(${rot.toFixed(2)}, ${tx.toFixed(2)}, ${ty.toFixed(2)})`,
          fill: textFill,
          "font-family": "Newsreader, Georgia, serif",
          "font-size": String(nameSize),
          "font-weight": "500",
        });
        lbl.textContent = shortFanName(p, maxCh);
        labelGroup.appendChild(lbl);

        const yrs = shortYears(p);
        if (yrs) {
          const [yx, yy] = polar(yrsR, midA);
          const sub = el("text", {
            x: yx.toFixed(2),
            y: yy.toFixed(2),
            "text-anchor": "middle",
            "dominant-baseline": "central",
            transform: `rotate(${rot.toFixed(2)}, ${yx.toFixed(2)}, ${yy.toFixed(2)})`,
            fill: subFill,
            "font-family": "Inter, sans-serif",
            "font-size": "10.5",
          });
          sub.textContent = yrs;
          labelGroup.appendChild(sub);
        }
      } else if (slot.gen === 1) {
        // Ring 1: Upright tangential 2-line layout around full 360° circle (Name always above Years)
        const isBottom = Math.abs(midA) > 90;
        const rot = isBottom ? midA + 180 : midA;
        const nameSize = 13.5;
        const maxCh = Math.max(12, Math.floor((arcSpanPx * 0.85) / (nameSize * 0.54)));
        const [nx, ny] = polar(midR + (isBottom ? -8 : 8), midA);
        const lbl = el("text", {
          x: nx.toFixed(2),
          y: ny.toFixed(2),
          "text-anchor": "middle",
          "dominant-baseline": "central",
          transform: `rotate(${rot.toFixed(2)}, ${nx.toFixed(2)}, ${ny.toFixed(2)})`,
          fill: textFill,
          "font-family": "Newsreader, Georgia, serif",
          "font-size": String(nameSize),
          "font-weight": "500",
        });
        lbl.textContent = shortFanName(p, maxCh);
        labelGroup.appendChild(lbl);

        const yrs = shortYears(p);
        if (yrs) {
          const [yx, yy] = polar(midR + (isBottom ? 10 : -10), midA);
          const sub = el("text", {
            x: yx.toFixed(2),
            y: yy.toFixed(2),
            "text-anchor": "middle",
            "dominant-baseline": "central",
            transform: `rotate(${rot.toFixed(2)}, ${yx.toFixed(2)}, ${yy.toFixed(2)})`,
            fill: subFill,
            "font-family": "Inter, sans-serif",
            "font-size": "10",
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

  // Left-to-Right Collapsible Pedigree Tree (Option A: readable, crisp, unfoldable on demand)
  function countHiddenAncestors(pid, seen = new Set()) {
    const pars = parentsOf[pid]?.parents || [];
    let total = 0;
    for (const par of pars) {
      if (!seen.has(par) && people[par]) {
        seen.add(par);
        total += 1 + countHiddenAncestors(par, seen);
      }
    }
    return total;
  }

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

    const rootId = people[state.pedRoot] ? state.pedRoot : "I1";
    const CW = 216, CH = 58, COL_GAP = 64, ROW_H = 74, PAD_X = 64, PAD_Y = 82;
    const defaultMaxDepth = 3; // 4 generations visible by default for instant crisp readability

    // Build recursive collapsible ancestor tree (left = Grandparent, expanding right = Parents)
    function buildNode(pid, depth, pathKey) {
      const p = people[pid];
      if (!p) return null;
      const pars = (parentsOf[pid]?.parents || []).filter((id) => people[id]);
      // Sort father above mother for classic genealogical convention
      pars.sort((a, b) => (people[a]?.sex === "M" ? -1 : 1) - (people[b]?.sex === "M" ? -1 : 1));
      const hasParents = pars.length > 0;
      const isExpanded =
        hasParents &&
        (state.pedExpandAll ||
          depth < defaultMaxDepth ||
          state.pedExpandedKeys.has(pathKey));
      const children = isExpanded
        ? pars.map((parId, i) => buildNode(parId, depth + 1, `${pathKey}.${i}`)).filter(Boolean)
        : [];
      return {
        pid,
        depth,
        key: pathKey,
        hasParents,
        isExpanded,
        hiddenCount: hasParents && !isExpanded ? countHiddenAncestors(pid, new Set([pid])) : 0,
        children,
        x: 0,
        y: 0,
      };
    }

    const rootNode = buildNode(rootId, 0, rootId);
    if (!rootNode) return;

    // Assign vertical positions via clean leaf-order traversal (parents centered over children)
    let leafRow = 0;
    let maxDepth = 0;
    const allNodes = [];
    const positions = {};

    function layoutTree(node) {
      if (node.depth > maxDepth) maxDepth = node.depth;
      node.x = PAD_X + node.depth * (CW + COL_GAP);
      if (!node.children.length) {
        node.y = PAD_Y + leafRow * ROW_H;
        leafRow++;
      } else {
        node.children.forEach(layoutTree);
        const firstY = node.children[0].y;
        const lastY = node.children[node.children.length - 1].y;
        node.y = (firstY + lastY) / 2;
      }
      allNodes.push(node);
      if (!positions[node.pid]) positions[node.pid] = { x: node.x, y: node.y };
    }
    layoutTree(rootNode);

    const totalW = PAD_X * 2 + (maxDepth + 1) * CW + maxDepth * COL_GAP + 40;
    const totalH = PAD_Y * 2 + Math.max(1, leafRow) * ROW_H;
    pedLayout = { positions, width: totalW, height: totalH, cw: CW, ch: CH };

    // Subtle vertical generation column headers across the top
    const colTitles = [
      "Grandparent",
      "Parents",
      "2nd Great",
      "3rd Great",
      "4th Great",
      "5th Great",
      "6th Great",
      "7th Great",
      "8th Great",
      "9th Great",
      "10th Great",
      "11th Great",
      "12th Great (1620)",
    ];
    for (let d = 0; d <= maxDepth; d++) {
      const colX = PAD_X + d * (CW + COL_GAP);
      bg.appendChild(
        el("line", {
          x1: colX - 18,
          y1: 38,
          x2: colX - 18,
          y2: totalH - 24,
          stroke: "rgba(42,34,24,0.06)",
          "stroke-width": "1",
          "stroke-dasharray": "3 5",
        })
      );
      const hdr = el("text", {
        x: colX + 4,
        y: 52,
        fill: "#867D71",
        "font-family": "Inter, sans-serif",
        "font-size": "10.5",
        "font-weight": "600",
        "letter-spacing": "0.08em",
      });
      hdr.textContent = (colTitles[d] || `Gen ${d}`).toUpperCase();
      bg.appendChild(hdr);
    }

    // Smooth horizontal cubic Bezier connectors
    allNodes.forEach((node) => {
      const x1 = node.x + CW;
      const y1 = node.y + CH / 2;
      node.children.forEach((par) => {
        const x2 = par.x;
        const y2 = par.y + CH / 2;
        const mx = (x1 + x2) / 2;
        edges.appendChild(
          el("path", {
            d: `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`,
            fill: "none",
            stroke: "rgba(42,34,24,0.22)",
            "stroke-width": "1.5",
          })
        );
      });
    });

    // Crisp horizontal ancestor cards + expand/collapse `+` toggles
    allNodes.forEach((node) => {
      const p = people[node.pid];
      const sel = state.selectedPersonId === node.pid;
      const dim = isPersonDimmed(p);
      const hasArt = p.artifactIds && p.artifactIds.length > 0;
      const g = el("g", {
        class: "ped-node",
        transform: `translate(${node.x},${node.y})`,
        opacity: dim ? "0.22" : "1",
      });

      g.appendChild(
        el("rect", {
          width: CW,
          height: CH,
          rx: 12,
          fill: sel ? "#1E1A15" : "#FFFDF9",
          stroke: sel ? "#1E1A15" : "rgba(42,34,24,0.16)",
          "stroke-width": sel ? "1.8" : "1.1",
        })
      );
      // Left branch accent stripe
      g.appendChild(
        el("rect", {
          x: 0,
          y: 10,
          width: 4,
          height: CH - 20,
          rx: 2,
          fill: branchAccent(p.branch),
        })
      );

      const nm = el("text", {
        x: 15,
        y: 25,
        fill: sel ? "#FFFFFF" : "#1E1A15",
        "font-family": "Newsreader, Georgia, serif",
        "font-size": "14.5",
        "font-weight": "500",
      });
      nm.textContent = truncate(p.name, 23);
      g.appendChild(nm);

      const sub = el("text", {
        x: 15,
        y: 44,
        fill: sel ? "rgba(255,255,255,0.72)" : "#7A7165",
        "font-family": "Inter, sans-serif",
        "font-size": "11",
      });
      const subText = shortYears(p) || p.birthPlace || "";
      sub.textContent = truncate(subText, 28);
      g.appendChild(sub);

      if (hasArt) {
        g.appendChild(
          el("circle", {
            cx: CW - 14,
            cy: 16,
            r: 3.5,
            fill: sel ? "#F5C26B" : "#C5892E",
          })
        );
      }

      g.addEventListener("click", () => {
        openProfileSheet(node.pid, { centerInTree: false });
        renderModernPedigree();
      });

      // Expand / Collapse toggle button on right edge for nodes with parents beyond default depth
      if (node.hasParents && (node.depth >= defaultMaxDepth || state.pedExpandAll)) {
        const tog = el("g", {
          class: "ped-toggle",
          transform: `translate(${CW + 12}, ${CH / 2})`,
        });
        tog.appendChild(
          el("circle", {
            cx: 0,
            cy: 0,
            r: 11,
            fill: node.isExpanded ? "#EFEAE0" : "#FFFDF9",
            stroke: "rgba(42,34,24,0.28)",
            "stroke-width": "1.2",
          })
        );
        const sym = el("text", {
          x: 0,
          y: 4,
          "text-anchor": "middle",
          fill: "#1E1A15",
          "font-family": "Inter, sans-serif",
          "font-size": node.isExpanded ? "13" : "10",
          "font-weight": "600",
        });
        sym.textContent = node.isExpanded ? "−" : `+${Math.min(node.hiddenCount, 99)}`;
        tog.appendChild(sym);
        tog.addEventListener("click", (e) => {
          e.stopPropagation();
          if (state.pedExpandAll) {
            state.pedExpandAll = false;
            state.pedExpandedKeys = new Set();
          } else if (state.pedExpandedKeys.has(node.key)) {
            state.pedExpandedKeys.delete(node.key);
          } else {
            state.pedExpandedKeys.add(node.key);
          }
          renderContextualChrome();
          renderModernPedigree();
        });
        g.appendChild(tog);
      }

      nodes.appendChild(g);
    });

    applyTreeTransform();
  }

  function renderTreeIndex() {
    const host = document.getElementById("treeListContainer");
    let html = "";
    for (let g = 0; g <= 12; g++) {
      const allInGen = (genOrder[String(g)] || []).filter((id) => !isPersonDimmed(people[id]));
      const ids = allInGen.filter((id) => !people[id].isCollateral);
      const sibCountInGen = allInGen.length - ids.length;
      if (!ids.length) continue;
      html += `
        <section>
          <h2 class="index-gen-head">${esc(genLabels[String(g)])}<span>${ids.length} ${ids.length === 1 ? "ancestor" : "ancestors"}${sibCountInGen > 0 ? ` · +${sibCountInGen} siblings` : ""}</span></h2>
          <div class="index-grid">
            ${ids
              .map((id) => {
                const p = people[id];
                const pars = (parentsOf[id]?.parents || []).filter((pid) => people[pid]);
                const chs = (childrenOf[id] || []).filter((cid) => people[cid] && !people[cid].isCollateral);
                const sibs = (p.siblings || []).filter((sid) => people[sid] && people[sid].isCollateral && !isPersonDimmed(people[sid]));
                const relChips = [
                  ...pars.slice(0, 2).map((pid) => `<span class="index-rel-chip is-parent" data-open-person="${pid}" title="Parent: ${esc(people[pid].name)}">↑ ${esc(truncate(people[pid].name.split(" ")[0], 14))}</span>`),
                  ...chs.slice(0, 2).map((cid) => `<span class="index-rel-chip is-child" data-open-person="${cid}" title="Child: ${esc(people[cid].name)}">↓ ${esc(truncate(people[cid].name.split(" ")[0], 14))}</span>`),
                ].join("");
                const sibDrawer = sibs.length
                  ? `<details class="index-sib-drawer">
                      <summary class="index-sib-toggle">+ ${sibs.length} ${sibs.length === 1 ? "sibling" : "siblings"} ▾</summary>
                      <div class="index-sib-list">
                        ${sibs
                          .map((sid) => {
                            const sp = people[sid];
                            const yrs = shortYears(sp);
                            return `<button type="button" class="index-sib-item" data-open-person="${sid}">
                              <span class="index-sib-name">${esc(sp.name)}</span>
                              ${yrs ? `<span class="index-sib-yr">${esc(yrs)}</span>` : ""}
                            </button>`;
                          })
                          .join("")}
                      </div>
                    </details>`
                  : "";
                return `
                <div class="index-card" role="button" tabindex="0" data-open-person="${id}" data-idx-id="${id}" data-idx-parents="${pars.join(",")}" data-idx-children="${chs.join(",")}">
                  <div class="index-card-top">
                    <span class="index-card-name">${esc(p.name)}</span>
                    <span class="swatch-dot" style="background:${branchAccent(p.branch)}"></span>
                  </div>
                  <span class="index-card-meta">${esc(shortYears(p) || p.relationSummary)}</span>
                  <span class="index-card-meta">${esc(truncate(p.birthPlace || p.deathPlace || "", 38))}</span>
                  ${relChips ? `<div class="index-rel-tags">${relChips}</div>` : ""}
                  ${sibDrawer}
                </div>`;
              })
              .join("")}
          </div>
        </section>`;
    }
    host.innerHTML = html;

    // Bind hover lineage highlighting (parents in next generation + children in previous generation)
    if (!host.dataset.hoverBound) {
      host.dataset.hoverBound = "1";
      host.addEventListener("mouseover", (e) => {
        const card = e.target.closest(".index-card");
        if (!card) return;
        host.classList.add("has-hover");
        host.querySelectorAll(".idx-hovered, .idx-rel-parent, .idx-rel-child").forEach((el) =>
          el.classList.remove("idx-hovered", "idx-rel-parent", "idx-rel-child")
        );
        card.classList.add("idx-hovered");
        const parIds = (card.dataset.idxParents || "").split(",").filter(Boolean);
        const chIds = (card.dataset.idxChildren || "").split(",").filter(Boolean);
        parIds.forEach((pid) => host.querySelector(`.index-card[data-idx-id="${pid}"]`)?.classList.add("idx-rel-parent"));
        chIds.forEach((cid) => host.querySelector(`.index-card[data-idx-id="${cid}"]`)?.classList.add("idx-rel-child"));
      });
      host.addEventListener("mouseleave", () => {
        host.classList.remove("has-hover");
        host.querySelectorAll(".idx-hovered, .idx-rel-parent, .idx-rel-child").forEach((el) =>
          el.classList.remove("idx-hovered", "idx-rel-parent", "idx-rel-child")
        );
      });
    }
  }

  // Pan & Pinch-to-Zoom helpers for Tree SVG (works cleanly on mobile touch & desktop, even when dragging on wedges!)
  function initTreeInteractions() {
    const svg = document.getElementById("treeSvg");
    const pointers = new Map();
    let dragActive = false;
    let movedEnough = false;
    let startX = 0, startY = 0, startTx = 0, startTy = 0;
    let pinchDist = 0, pinchMidX = 0, pinchMidY = 0, pinchStartZoom = 1, pinchStartTx = 0, pinchStartTy = 0;
    let suppressClickUntil = 0;

    function getPinchMetrics() {
      const pts = Array.from(pointers.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      return {
        dist: Math.hypot(dx, dy) || 1,
        mx: (pts[0].x + pts[1].x) / 2,
        my: (pts[0].y + pts[1].y) / 2,
      };
    }

    // Intercept clicks right after a drag or pinch so swiping on a wedge doesn't accidentally open a profile
    svg.addEventListener(
      "click",
      (e) => {
        if (performance.now() < suppressClickUntil) {
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true
    );

    svg.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".ped-toggle")) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 1) {
        dragActive = true;
        movedEnough = false;
        startX = e.clientX;
        startY = e.clientY;
        startTx = state.tx;
        startTy = state.ty;
      } else if (pointers.size === 2) {
        try { svg.setPointerCapture(e.pointerId); } catch {}
        dragActive = false;
        movedEnough = true;
        const m = getPinchMetrics();
        const rect = svg.getBoundingClientRect();
        pinchDist = m.dist;
        pinchMidX = m.mx - rect.left;
        pinchMidY = m.my - rect.top;
        pinchStartZoom = state.zoom;
        pinchStartTx = state.tx;
        pinchStartTy = state.ty;
      }
    });

    svg.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 2) {
        const m = getPinchMetrics();
        const rect = svg.getBoundingClientRect();
        const curMidX = m.mx - rect.left;
        const curMidY = m.my - rect.top;
        const nextZoom = Math.max(0.2, Math.min(3.8, pinchStartZoom * (m.dist / pinchDist)));
        const ratio = nextZoom / pinchStartZoom;
        state.zoom = nextZoom;
        state.tx = curMidX - (pinchMidX - pinchStartTx) * ratio;
        state.ty = curMidY - (pinchMidY - pinchStartTy) * ratio;
        suppressClickUntil = performance.now() + 300;
        applyTreeTransform();
        return;
      }

      if (pointers.size === 1 && dragActive) {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!movedEnough && Math.hypot(dx, dy) > 6) {
          movedEnough = true;
          try { svg.setPointerCapture(e.pointerId); } catch {}
        }
        if (movedEnough) {
          state.tx = startTx + dx;
          state.ty = startTy + dy;
          suppressClickUntil = performance.now() + 260;
          applyTreeTransform();
        }
      }
    });

    function endPointer(e) {
      pointers.delete(e.pointerId);
      if (pointers.size === 1) {
        // Smooth handoff from 2-finger pinch back to 1-finger pan
        const rem = Array.from(pointers.values())[0];
        dragActive = true;
        movedEnough = true;
        startX = rem.x;
        startY = rem.y;
        startTx = state.tx;
        startTy = state.ty;
      } else if (pointers.size === 0) {
        dragActive = false;
      }
    }

    svg.addEventListener("pointerup", endPointer);
    svg.addEventListener("pointercancel", endPointer);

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
      const fanD = fanGeometry.maxR * 2.08;
      const z = Math.min((rect.width - 70) / fanD, (rect.height - 125) / fanD);
      state.zoom = Math.max(0.22, Math.min(1.05, z));
      state.tx = rect.width / 2 - fanGeometry.cx * state.zoom;
      state.ty = rect.height / 2 - fanGeometry.cy * state.zoom + 6;
    } else if (pedLayout) {
      const z = Math.min((rect.width - 100) / pedLayout.width, (rect.height - 150) / pedLayout.height);
      state.zoom = Math.max(0.42, Math.min(1.05, z));
      state.tx = Math.max(32, (rect.width - pedLayout.width * state.zoom) / 2);
      state.ty = Math.max(54, (rect.height - pedLayout.height * state.zoom) / 2);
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
    } else if (state.treeMode === "pedigree") {
      const branchToRoot = { hanson: "I1", albright: "I2", parsons: "I3", tulk: "I4" };
      const p = people[pid];
      if (p && (!pedLayout || !pedLayout.positions[pid])) {
        if (branchToRoot[p.branch]) state.pedRoot = branchToRoot[p.branch];
        if ((p.gen ?? 0) > 3) state.pedExpandAll = true;
        renderContextualChrome();
        renderModernPedigree();
      }
      if (pedLayout && pedLayout.positions[pid]) {
        const pos = pedLayout.positions[pid];
        state.zoom = 0.95;
        state.tx = targetCx - (pos.x + pedLayout.cw / 2) * state.zoom;
        state.ty = targetCy - (pos.y + pedLayout.ch / 2) * state.zoom;
        applyTreeTransform();
      }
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

    const sibList = (p.siblings || []).filter((sid) => people[sid]);
    const familyTabHTML = `
      ${pInfo && pInfo.parents.length ? `<div class="section-micro">Parents</div>${pInfo.parents.map((pid) => relBtn(pid, people[pid]?.sex === "M" ? "Father" : "Mother")).join("")}` : ""}
      ${spList.length ? `<div class="section-micro">Spouse</div>${spList.map((s) => relBtn(s.id, s.fam.marr ? `Married ${s.fam.marr}` : "Spouse")).join("")}` : ""}
      ${sibList.length ? `<div class="section-micro">Siblings (${sibList.length})</div>${sibList.map((sid) => relBtn(sid, people[sid]?.sex === "M" ? "Brother" : people[sid]?.sex === "F" ? "Sister" : "Sibling")).join("")}` : ""}
      ${chList.length ? `<div class="section-micro">Children in Tree (${chList.length})</div>${chList.map((cid) => relBtn(cid, "Child")).join("")}` : ""}
    `;

    // Sources tab — confidence evidence banner + embedded archival scans directly under verified sources!
    const conf = p.confidence || { grade: "B", label: "Strong", detail: "" };
    const confBannerHTML = `<div class="conf-note-box"><strong>Evidence Confidence — Grade ${esc(conf.grade)} (${esc(conf.label)}):</strong> ${esc(conf.detail)}</div>`;
    const sourcesTabHTML =
      confBannerHTML +
      (p.sources && p.sources.length
        ? p.sources
            .map((sid) => {
              const s = sources[sid];
              if (!s) return "";
              const linkedRecs = (s.recordIds || [])
                .map((rid) => artifactsById[rid])
                .filter((a) => a && a.kind === "record");
              const fallbackArt = !linkedRecs.length
                ? (s.recordIds || []).map((rid) => artifactsById[rid]).filter(Boolean).slice(0, 1)
                : [];
              const scans = [...linkedRecs.slice(0, 2), ...fallbackArt];
              return `
                <div class="src-row">
                  <strong>${esc(s.title)}</strong>
                  <div>${esc(s.pub)}</div>
                  ${
                    scans.length
                      ? `<div class="src-scan-strip">
                          ${scans
                            .map(
                              (sc) => `
                            <button class="src-scan-card" data-open-lightbox="${sc.id}">
                              <img src="${esc(sc.image)}" alt="${esc(sc.title)}" loading="lazy" />
                              <span class="src-scan-meta">
                                <span class="src-scan-title">${esc(truncate(sc.title, 48))}</span>
                                <span class="src-scan-cta">${esc(sc.refCode || "PRIMARY SCAN")} · ZOOM ↗</span>
                              </span>
                            </button>`
                            )
                            .join("")}
                        </div>`
                      : ""
                  }
                </div>`;
            })
            .join("")
        : `<p style="color:var(--ink-3);font-size:13px">No additional source citations recorded.</p>`);

    const firstName = (p.name || "").split(/\s+/)[0] || p.name;
    const memoryBoxHTML = `
      <details class="memory-box">
        <summary>
          <span>✉ Share a memory or correction about ${esc(firstName)}</span>
          <span style="color:var(--ink-3)">+</span>
        </summary>
        <div class="memory-form">
          <textarea id="memoryTextarea" class="memory-textarea" placeholder="Add a family story, photo note, nickname, or date correction..."></textarea>
          <div class="memory-actions">
            <button id="memoryEmailBtn" class="btn-dark" type="button">Send via Email</button>
            <button id="memoryCopyBtn" class="btn-glass" type="button">Copy Note</button>
          </div>
        </div>
      </details>
    `;

    const wikiArt = wikiByPersonId[p.id];
    const wikiBannerHTML = wikiArt
      ? `<div class="prof-wiki-banner">
           <span>Full Encyclopedia Biography Available</span>
           <button class="btn-dark" style="padding:5px 11px;font-size:12px" data-open-wiki="${esc(wikiArt.slug)}">Read Wiki →</button>
         </div>`
      : "";

    const storyTabHTML = `
      ${wikiBannerHTML}
      ${pathsHTML}
      ${p.note ? `<p class="prof-bio">${esc(p.note)}</p>` : ""}
      ${artStripHTML}
      ${eventsHTML}
      ${memoryBoxHTML}
    `;

    document.getElementById("profileSheetBody").innerHTML = `
      <div class="prof-head">
        <div class="prof-avatar">${avatarHTML}</div>
        <div>
          <h2 class="prof-name">${esc(p.name)}</h2>
          <div class="prof-sub">${esc(p.relationSummary)}${shortYears(p) ? " · " + shortYears(p) : ""}</div>
          <span class="conf-badge grade-${esc(conf.grade)}" title="${esc(conf.detail)}">Grade ${esc(conf.grade)} · ${esc(conf.label)}</span>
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

    const memEmailBtn = document.getElementById("memoryEmailBtn");
    const memCopyBtn = document.getElementById("memoryCopyBtn");
    const memArea = document.getElementById("memoryTextarea");
    memEmailBtn?.addEventListener("click", () => {
      const text = (memArea?.value || "").trim() || `Here is a memory or note about ${p.name}:`;
      const subj = encodeURIComponent(`Family Archive Note: ${p.name} (${p.id})`);
      const body = encodeURIComponent(`${p.name} (${shortYears(p) || p.relationSummary})\n\n${text}`);
      window.location.href = `mailto:?subject=${subj}&body=${body}`;
    });
    memCopyBtn?.addEventListener("click", async () => {
      const text = (memArea?.value || "").trim();
      const formatted = `Family Archive Note — ${p.name} (${p.id}):\n${text || "(write memory here)"}`;
      try {
        await navigator.clipboard.writeText(formatted);
        memCopyBtn.textContent = "Copied ✓";
        setTimeout(() => (memCopyBtn.textContent = "Copy Note"), 1800);
      } catch {
        memArea?.select();
      }
    });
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
    leafletMap.on("move zoom resize", () => {
      if (state.mapMode === "heatmap") drawHeatmapCanvas();
    });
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
    tilePane?.classList.remove("minimal-tone", "dark-tone");
    if (state.mapStyle === "dark") {
      tilePane?.classList.add("dark-tone");
      tileBaseLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
        attribution: "&copy; Esri · World Dark Gray",
        maxZoom: 12,
      }).addTo(leafletMap);
      tileRefLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", {
        maxZoom: 12,
        opacity: 0.72,
      }).addTo(leafletMap);
    } else if (state.mapStyle === "minimal") {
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

  function matchesHeatEra(yr) {
    if (state.heatEra === "all") return true;
    if (!yr) return false;
    if (state.heatEra === "pre1800") return yr < 1800;
    if (state.heatEra === "1800s") return yr >= 1800 && yr <= 1879;
    if (state.heatEra === "1900s") return yr >= 1880;
    return true;
  }

  function getActiveHeatmapPlaces() {
    const out = [];
    heatmapPlaces.forEach((loc) => {
      const filtered = loc.people.filter((entry) => {
        if (!people[entry.id]) return false;
        if (state.heatBranch !== "all" && entry.branch !== state.heatBranch) return false;
        if (!matchesHeatEra(entry.year)) return false;
        return true;
      });
      if (filtered.length) {
        out.push({ ...loc, filteredPeople: filtered, count: filtered.length });
      }
    });
    return out;
  }

  function drawHeatmapCanvas() {
    const canvas = document.getElementById("heatmapCanvas");
    if (!canvas || !leafletMap) return;
    if (state.mapMode !== "heatmap") {
      canvas.classList.add("hidden");
      return;
    }
    canvas.classList.remove("hidden");
    const size = leafletMap.getSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(size.x * dpr) || canvas.height !== Math.round(size.y * dpr)) {
      canvas.width = Math.round(size.x * dpr);
      canvas.height = Math.round(size.y * dpr);
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);

    const active = getActiveHeatmapPlaces();
    if (!active.length) return;
    const z = leafletMap.getZoom();
    const zoomScale = Math.max(0.7, Math.min(1.65, 0.55 + z * 0.13));

    // Draw largest rings first so smaller nearby towns stay crisp and legible on top
    const ordered = [...active].sort((a, b) => b.count - a.count);
    ordered.forEach((loc) => {
      const pt = leafletMap.latLngToContainerPoint([loc.lat, loc.lng]);
      if (pt.x < -120 || pt.y < -120 || pt.x > size.x + 120 || pt.y > size.y + 120) return;
      const r = Math.min(64, (11 + Math.sqrt(loc.count) * 8.2) * zoomScale);
      const isSel = loc.id === state.selectedHeatId;

      const palette =
        loc.count >= 12
          ? { fill: "rgba(154, 61, 36, 0.13)", stroke: "rgba(154, 61, 36, 0.72)", inner: "rgba(154, 61, 36, 0.42)", lw: 1.35 }
          : loc.count >= 4
          ? { fill: "rgba(140, 98, 43, 0.12)", stroke: "rgba(140, 98, 43, 0.66)", inner: "rgba(140, 98, 43, 0.40)", lw: 1.15 }
          : { fill: "rgba(120, 105, 84, 0.10)", stroke: "rgba(120, 105, 84, 0.52)", inner: null, lw: 1.0 };

      // Crisp proportional fill + solid survey ring
      ctx.setLineDash([]);
      ctx.fillStyle = palette.fill;
      ctx.strokeStyle = palette.stroke;
      ctx.lineWidth = palette.lw;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Secondary dashed concentric ring for warm/hot clusters
      if (loc.count >= 4 && palette.inner) {
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = palette.inner;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r * 0.64, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Tight inner solid ring for major ancestral hubs
      if (loc.count >= 12 && palette.inner) {
        ctx.setLineDash([]);
        ctx.strokeStyle = palette.inner;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r * 0.38, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Crisp iron-gall halo around currently selected place
      if (isSel) {
        ctx.setLineDash([]);
        ctx.strokeStyle = "#221D17";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
    ctx.setLineDash([]);
  }

  function focusHeatPlace(locId) {
    const active = getActiveHeatmapPlaces();
    const loc = active.find((x) => x.id === locId);
    if (!loc) return;
    state.selectedHeatId = locId;
    renderMapFeatures();

    const sheet = document.getElementById("placeSheet");
    sheet.classList.remove("hidden");
    const roleCounts = { Born: 0, Lived: 0, Married: 0, Died: 0, Buried: 0, Settled: 0 };
    loc.filteredPeople.forEach((e) => e.roles.forEach((r) => { if (r in roleCounts) roleCounts[r]++; }));
    const roleSummary = Object.entries(roleCounts)
      .filter(([, c]) => c > 0)
      .map(([k, c]) => `<span class="hm-role-pill">${c} ${k}</span>`)
      .join("");

    const years = loc.filteredPeople.map((e) => e.year).filter(Boolean);
    const span = years.length ? (Math.min(...years) === Math.max(...years) ? `${Math.min(...years)}` : `${Math.min(...years)} – ${Math.max(...years)}`) : "";

    document.getElementById("placeSheetBadge").textContent = `Heatmap Hotspot · ${loc.count} ${loc.count === 1 ? "Ancestor" : "Ancestors"}`;
    document.getElementById("placeSheetBody").innerHTML = `
      <h2 class="prof-name" style="margin-bottom:4px">${esc(loc.name)}</h2>
      <div class="prof-sub" style="margin-bottom:10px">${esc(loc.region)}${span ? " · " + span : ""}</div>
      <div class="hm-role-row">${roleSummary}</div>
      <div class="section-micro" style="margin-top:14px">Ancestors at this Location (${loc.count})</div>
      ${loc.filteredPeople
        .map((e) => {
          const p = people[e.id];
          return `
            <button class="rel-row" data-open-person="${e.id}">
              <span>
                <span class="rel-row-name"><span class="hm-branch-dot" style="background:${branchAccent(e.branch)}"></span>${esc(p.name)}</span>
                <span class="rel-row-sub">${esc(e.roles.join(" · "))}${shortYears(p) ? " · " + shortYears(p) : ""}</span>
              </span>
              <span class="hm-open-lbl">Profile →</span>
            </button>`;
        })
        .join("")}
    `;

    if (leafletMap) {
      const targetZoom = Math.max(leafletMap.getZoom(), 6);
      const mobileOffsetLat = window.innerWidth <= 768 ? -1.2 : 0;
      leafletMap.flyTo([loc.lat + mobileOffsetLat, loc.lng], targetZoom, { duration: 0.9 });
    }
  }

  function renderMapFeatures() {
    if (!mapOverlayGroup) return;
    mapOverlayGroup.clearLayers();
    const viewEl = document.getElementById("view-map");
    const tourZone = document.getElementById("mapTourZone");
    const legendEl = document.getElementById("heatmapLegend");
    const isHeat = state.mapMode === "heatmap";

    viewEl?.classList.remove("is-heatmap");
    tourZone?.classList.toggle("hidden", isHeat);
    legendEl?.classList.toggle("hidden", !isHeat);

    if (isHeat) {
      const active = getActiveHeatmapPlaces();
      const uniq = new Set();
      active.forEach((l) => l.filteredPeople.forEach((e) => uniq.add(e.id)));
      const statsEl = document.getElementById("heatmapStats");
      if (statsEl) {
        statsEl.textContent = `${uniq.size} ${uniq.size === 1 ? "ancestor" : "ancestors"} · ${active.length} ${active.length === 1 ? "place" : "places"}`;
      }

      active.forEach((loc) => {
        const isSel = loc.id === state.selectedHeatId;
        const tier = loc.count >= 12 ? "hot" : loc.count >= 4 ? "warm" : "cool";
        const sz = tier === "hot" ? 28 : tier === "warm" ? 22 : 14;
        const icon = L.divIcon({
          className: "",
          html: `<div class="heat-pin is-${tier} ${isSel ? "active" : ""}">${loc.count >= 3 ? loc.count : ""}</div>`,
          iconSize: [sz, sz],
          iconAnchor: [sz / 2, sz / 2],
        });
        const m = L.marker([loc.lat, loc.lng], { icon, zIndexOffset: isSel ? 900 : 100 + loc.count * 10 }).addTo(mapOverlayGroup);
        m.bindTooltip(`<strong>${esc(loc.name)}</strong> · ${loc.count} ${loc.count === 1 ? "ancestor" : "ancestors"}`, { direction: "top", offset: [0, -10] });
        m.on("click", () => focusHeatPlace(loc.id));
      });
      drawHeatmapCanvas();
      return;
    }

    document.getElementById("heatmapCanvas")?.classList.add("hidden");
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
      // On mobile, offset target slightly south so the pin centers cleanly in the visible top half above the compact Place card
      const mobileOffsetLat = window.innerWidth <= 768 ? -1.4 : 0;
      leafletMap.flyTo([st.lat + mobileOffsetLat, st.lng], 6, { duration: 1.15 });
    }
  }

  function fitMapBounds() {
    if (!leafletMap) return;
    if (state.mapMode === "heatmap") {
      const active = getActiveHeatmapPlaces();
      if (!active.length) return;
      const bounds = L.latLngBounds(active.map((l) => [l.lat, l.lng]));
      leafletMap.fitBounds(bounds, { padding: [70, 70], maxZoom: 6 });
      return;
    }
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
  // VIEW 4: EDITORIAL BLOG-STYLE ARTIFACTS & PRIMARY RECORDS + DARK LIGHTBOX
  // =========================================================================
  function renderArtifactsView() {
    const toolbar = document.getElementById("artifactsToolbar");
    if (toolbar) {
      const nArt = artifacts.filter((a) => a.kind !== "record").length;
      const nRec = artifacts.filter((a) => a.kind === "record").length;
      toolbar.innerHTML = `
        <div class="wiki-filter-group">
          <button class="wiki-pill ${state.artFilter === "all" ? "active" : ""}" data-art-filter="all">All (${artifacts.length})</button>
          <button class="wiki-pill ${state.artFilter === "record" ? "active" : ""}" data-art-filter="record">Primary Records (${nRec})</button>
          <button class="wiki-pill ${state.artFilter === "artifact" ? "active" : ""}" data-art-filter="artifact">Artifacts &amp; Places (${nArt})</button>
        </div>
        <div class="wiki-filter-group">
          <button class="wiki-pill ${state.artView === "gallery" ? "active" : ""}" data-art-mode="gallery">Blog</button>
          <button class="wiki-pill ${state.artView === "index" ? "active" : ""}" data-art-mode="index">Catalog</button>
        </div>`;
      toolbar.querySelectorAll("[data-art-filter]").forEach((b) =>
        b.addEventListener("click", () => {
          state.artFilter = b.dataset.artFilter;
          renderArtifactsView();
        })
      );
      toolbar.querySelectorAll("[data-art-mode]").forEach((b) =>
        b.addEventListener("click", () => {
          state.artView = b.dataset.artMode;
          renderArtifactsView();
        })
      );
    }

    const gal = document.getElementById("artifactsGallery");
    const idx = document.getElementById("artifactsIndex");
    gal.classList.toggle("hidden", state.artView !== "gallery");
    idx.classList.toggle("hidden", state.artView !== "index");

    const filtered = artifacts.filter((a) => {
      if (state.artFilter === "record") return a.kind === "record";
      if (state.artFilter === "artifact") return a.kind !== "record";
      return true;
    });

    gal.innerHTML = filtered
      .map((a) => {
        const isRec = a.kind === "record";
        const pids = (a.personIds || []).filter((pid) => people[pid]).slice(0, 5);
        const firstLink = (a.links || [])[0];
        return `
      <article class="art-blog-post ${isRec ? "is-record" : ""}">
        <button class="art-blog-media" data-open-lightbox="${a.id}" aria-label="Zoom ${esc(a.title)}">
          <img class="${a.image.endsWith(".svg") ? "is-diagram" : ""}" src="${esc(a.image)}" alt="${esc(a.title)}" loading="lazy" />
          <span class="art-blog-zoom-hint">
            <span>${isRec ? "Original Archive Scan" : a.image.endsWith(".svg") ? "Lineage Diagram" : "Archival Plate"}</span>
            <span>Zoom Plate ↗</span>
          </span>
        </button>
        <div class="art-blog-body">
          <div class="art-blog-meta-row">
            ${a.refCode ? `<span class="ref-stamp">${esc(a.refCode)}</span>` : ""}
            <span class="art-kind-badge">${esc(a.category)} · ${esc(a.era)}</span>
          </div>
          <h2 class="art-blog-title">${esc(a.title)}</h2>
          <p class="art-blog-sub">${esc(a.subtitle)}</p>
          ${
            a.secondaryImage
              ? `<div class="art-secondary-portrait">
                  <img src="${esc(a.secondaryImage)}" alt="${esc(a.secondaryCaption || a.title)}" loading="lazy" />
                  <span>${esc(a.secondaryCaption || "")}</span>
                </div>`
              : ""
          }
          <p class="art-blog-summary">${esc(a.summary)}</p>
          ${
            a.callouts && a.callouts.length
              ? `<div class="art-blog-callouts">
                  ${a.callouts
                    .slice(0, 2)
                    .map(
                      (c) => `<div class="art-blog-callout-line"><strong>${esc(c.title)}:</strong> ${esc(c.detail)}</div>`
                    )
                    .join("")}
                </div>`
              : ""
          }
          <div class="art-blog-footer">
            <button class="btn-dark" data-open-lightbox="${a.id}">Inspect &amp; Zoom ↗</button>
            ${
              firstLink
                ? `<a class="btn-glass" style="text-decoration:none" href="${esc(firstLink.url)}" target="_blank" rel="noopener noreferrer">${esc(truncate(firstLink.label, 34))} ↗</a>`
                : ""
            }
            ${pids
              .map(
                (pid) => `<button class="person-chip-light" style="margin:0" data-jump-tree-person="${pid}"><span class="swatch-dot" style="background:${branchAccent(people[pid].branch)}"></span>${esc(people[pid].name)}</button>`
              )
              .join("")}
          </div>
        </div>
      </article>`;
      })
      .join("");

    idx.innerHTML = filtered
      .map(
        (a) => `
      <button class="art-idx-row" data-open-lightbox="${a.id}">
        <span style="font-family:var(--serif);color:var(--ink-3)">${esc(a.era)}</span>
        <span>
          <strong style="display:block;font-family:var(--serif);font-size:17px;font-weight:500;color:var(--ink)">${esc(a.title)}</strong>
          <span style="font-size:12.5px;color:var(--ink-3)">${esc(a.refCode ? a.refCode + " · " : "")}${esc(a.subtitle)}</span>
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
      <div class="lb-eyebrow">${a.refCode ? esc(a.refCode) + " · " : ""}${esc(a.category)} · ${esc(a.era)}</div>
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
    const toolbar = document.getElementById("timelineToolbar");
    if (toolbar) {
      toolbar.innerHTML = `
        <div class="wiki-filter-group">
          ${Object.entries(branches)
            .map(
              ([k, b]) => `<button class="wiki-pill ${state.tlBranch === k ? "active" : ""}" data-tl-f="${k}">${esc(b.short)}</button>`
            )
            .join("")}
        </div>`;
      toolbar.querySelectorAll("[data-tl-f]").forEach((b) =>
        b.addEventListener("click", () => {
          state.tlBranch = b.dataset.tlF;
          renderTimelineView();
        })
      );
    }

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

    const dedicationHTML = dedication
      ? `
      <section class="dedication-card">
        <div class="dedication-kicker">${esc(dedication.eyebrow)}</div>
        <h2 class="dedication-title">${esc(dedication.title)}</h2>
        ${(dedication.paragraphs || []).map((t) => `<p class="dedication-body">${esc(t)}</p>`).join("")}
        <div class="dedication-sign">${esc(dedication.signature)}</div>
      </section>`
      : "";

    const book = document.getElementById("chronicleBook");
    book.innerHTML = `
      <header class="book-cover-head">
        <div class="hero-kicker">An Illustrated Family Chronicle</div>
        <h1>Hanson, Albright, Parsons &amp; Tulk</h1>
        <p style="font-family:var(--serif);font-style:italic;font-size:17px;color:var(--ink-3);margin:0">Four centuries of verified lives across Norway, England, Germany, Newfoundland &amp; America</p>
      </header>
      ${dedicationHTML}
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
      ${
        auditSummary
          ? `
        <section class="audit-appendix" id="chronicle-audit">
          <div class="dedication-kicker">Appendix · ${esc(auditSummary.framework)}</div>
          <h2 class="dedication-title" style="margin-bottom:8px">Research Methodology &amp; Confidence Audit</h2>
          <p class="book-p" style="font-size:15.5px;margin-bottom:6px">
            Every lineage link in this archive (${meta.totalPeople} individuals across ${meta.totalFamilies} families and ${meta.totalSources} sources) was audited in ${esc(auditSummary.date)} for biological chronology, primary-record support, and source independence. Every ancestor profile carries a confidence badge reflecting its evidence tier.
          </p>
          <div class="audit-bar" role="img" aria-label="49% Grade A Proven, 36% Grade B Strong, 15% Grade C Moderate, 0% Grade D Flagged">
            ${auditSummary.stats
              .filter((st) => st.pct > 0)
              .map((st) => `<div class="audit-bar-seg grade-${st.grade}" style="width:${st.pct}%"></div>`)
              .join("")}
          </div>
          <div class="audit-grid">
            ${auditSummary.stats
              .map(
                (st) => `
              <div class="audit-tier-card">
                <div class="audit-tier-head">
                  <span class="conf-badge grade-${st.grade}" style="margin-top:0">Grade ${esc(st.grade)} · ${esc(st.label)}</span>
                  <span class="audit-tier-pct">${st.pct}% (${st.count})</span>
                </div>
                <p>${esc(st.desc)}</p>
              </div>`
              )
              .join("")}
          </div>
          <div class="section-micro" style="margin-top:0">Transparent Notes on Deepest Edges (Grade C)</div>
          <div class="audit-notes-list">
            ${auditSummary.openNotes
              .map((n) => `<div class="audit-note-row"><strong>${esc(n.title)}</strong>${esc(n.detail)}</div>`)
              .join("")}
          </div>
        </section>`
          : ""
      }
    `;
  }

  // =========================================================================
  // SPOTLIGHT COMMAND PALETTE (⌘K)
  // =========================================================================
  function buildSearchIndex() {
    const items = [
      {
        type: "Tool",
        id: "connect",
        title: "☍ How Are We Related? (Connection Finder)",
        sub: "Trace exact bloodline paths between any two family members",
        hay: "connect relationship how are we related cousin path lineage bloodline tool",
      },
    ];
    Object.values(people).forEach((p) => {
      items.push({
        type: "Ancestor",
        id: p.id,
        title: p.name + (p.nick ? ` “${p.nick}”` : ""),
        sub: `${p.relationSummary}${shortYears(p) ? " · " + shortYears(p) : ""}${p.birthPlace ? " · " + p.birthPlace : ""}`,
        hay: `${p.name} ${p.nick} ${p.birthPlace} ${p.deathPlace} ${p.note} ${p.occu}`.toLowerCase(),
      });
    });
    wikiArticles.forEach((w) => {
      items.push({
        type: "Wiki",
        id: w.slug,
        title: w.title,
        sub: `${w.kind === "event" ? "Historical Event" : "Biography"}${w.era ? " · " + w.era : ""}${w.subtitle ? " · " + w.subtitle : ""}`,
        hay: `${w.title} ${w.subtitle || ""} ${w.lead || ""} ${w.era || ""} wiki encyclopedia`.toLowerCase(),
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
      ? SEARCH_INDEX.filter((it) => it.hay.includes(term)).slice(0, 20)
      : [
          ...SEARCH_INDEX.filter((x) => x.type === "Tool" && x.id === "connect"),
          ...["I48", "I30", "I9", "I55", "I63", "I100"].map((id) => SEARCH_INDEX.find((x) => x.type === "Ancestor" && x.id === id)).filter(Boolean),
          ...["louis-hebert", "william-brewster", "presidential-cousins-warren"].map((slug) => SEARCH_INDEX.find((x) => x.type === "Wiki" && x.id === slug)).filter(Boolean),
          ...SEARCH_INDEX.filter((x) => x.type === "Artifact").slice(0, 3),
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
    } else if (m.type === "Wiki") {
      navigate("wiki", { wikiSlug: m.id });
    } else if (m.type === "Tool" && m.id === "connect") {
      openConnectModal();
    }
  }

  // =========================================================================
  // VIEW 7: SIX REMARKABLE DISCOVERIES (CHRONICLE-STYLE EDITORIAL PAGE)
  // =========================================================================
  function renderDiscoveriesView() {
    const rail = document.getElementById("discoveriesRail");
    const book = document.getElementById("discoveriesBook");
    if (!rail || !book) return;

    const list = discoveries || [];
    rail.innerHTML = list
      .map((d, i) => `<button class="rail-tick ${i === 0 ? "active" : ""}" data-jump-disc="${d.id}" title="${esc(d.title)}"></button>`)
      .join("");
    rail.querySelectorAll("[data-jump-disc]").forEach((b) =>
      b.addEventListener("click", () => document.getElementById(b.dataset.jumpDisc)?.scrollIntoView({ behavior: "smooth" }))
    );

    const connectHints = {
      "disc-mayflower": { pair: "I3,I48", label: "☍ Trace Both Mayflower Paths" },
      "disc-newfoundland": { pair: "I4,I100", label: "☍ Trace All 3 Pinchard's Island Paths" },
    };

    book.innerHTML = `
      <header class="book-cover-head">
        <div class="hero-kicker">Start Here · Highlights of the Archive</div>
        <h1>Eight Remarkable Discoveries</h1>
        <p style="font-family:var(--serif);font-style:italic;font-size:17px;color:var(--ink-3);margin:0">
          Eight standout stories uncovered across four centuries of primary records, standing buildings, and museum collections
        </p>
      </header>
      ${list
        .map((d, i) => {
          const art = artifactsById[d.targetId] || null;
          const conn = connectHints[d.id] || null;
          const callouts = art?.callouts || [];
          const links = art?.links || [];
          const pids = (art?.personIds || []).filter((pid) => people[pid]);
          const num = String(i + 1).padStart(2, "0");
          return `
        <section class="book-chapter" id="${d.id}">
          <div class="chapter-kicker">Discovery ${num} · ${esc(d.kicker)}</div>
          <h2 class="chapter-title">${esc(d.title)}</h2>
          ${art?.subtitle ? `<p class="chapter-sub">${esc(art.subtitle)}</p>` : ""}
          <figure class="book-figure">
            <img src="${esc(d.image)}" alt="${esc(d.title)}" loading="lazy" />
            <figcaption>${esc(art?.imageCaption || art?.location || d.kicker)}</figcaption>
          </figure>
          <p class="book-p">${esc(d.text || "")}</p>
          ${
            d.spotlight
              ? `<div class="disc-spotlight">
                  <img src="${esc(d.spotlight.image)}" alt="${esc(d.spotlight.title)}" loading="lazy" />
                  <div>
                    <div class="disc-spotlight-kicker">${esc(d.spotlight.kicker)}</div>
                    <h3>${esc(d.spotlight.title)}</h3>
                    <p>${esc(d.spotlight.text)}</p>
                  </div>
                </div>`
              : ""
          }
          ${
            d.diagram
              ? `<figure class="book-figure disc-diagram-figure" data-open-lightbox="${esc(d.diagram.artifactId)}">
                  <img src="${esc(d.diagram.image)}" alt="${esc(d.title)} diagram" loading="lazy" />
                  <figcaption>${esc(d.diagram.caption)}</figcaption>
                </figure>`
              : ""
          }
          ${art?.summary ? `<p class="book-p">${esc(art.summary)}</p>` : ""}
          ${
            callouts.length
              ? `<div class="disc-highlights">
                  ${callouts
                    .map(
                      (c) => `
                    <div class="disc-highlight-item">
                      <strong>${esc(c.title)}</strong>
                      <p>${esc(c.detail)}</p>
                    </div>`
                    )
                    .join("")}
                </div>`
              : ""
          }
          <div class="disc-actions-row">
            ${art ? `<button class="btn-dark" data-open-lightbox="${art.id}">Inspect Full Plate in Lightbox ↗</button>` : ""}
            ${!art && d.actionType === "person" && people[d.targetId] ? `<button class="btn-dark" data-jump-tree-person="${d.targetId}">${esc(d.actionLabel || "Open in Family Tree →")}</button>` : ""}
            ${conn ? `<button class="btn-glass" data-open-connect="${conn.pair}">${esc(conn.label)}</button>` : ""}
            ${links
              .slice(0, 1)
              .map(
                (l) => `<a class="btn-glass" style="text-decoration:none" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`
              )
              .join("")}
          </div>
          ${
            pids.length
              ? `<div class="chapter-people-bar">
                  <div class="section-micro" style="margin-top:0">Connected Ancestors</div>
                  <div>
                    ${pids
                      .map(
                        (pid) => `<button class="person-chip-light" data-jump-tree-person="${pid}"><span class="swatch-dot" style="background:${branchAccent(people[pid].branch)}"></span>${esc(people[pid].name)}</button>`
                      )
                      .join("")}
                  </div>
                </div>`
              : ""
          }
        </section>`;
        })
        .join("")}
    `;
  }

  // =========================================================================
  // VIEW 8: FAMILY ENCYCLOPEDIA & WIKI (Wikipedia-Inspired Layout)
  // =========================================================================
  function renderWikiView() {
    const container = document.getElementById("wikiContainer");
    if (!container) return;

    if (state.wikiSlug && wikiBySlug[state.wikiSlug]) {
      renderWikiArticle(container, wikiBySlug[state.wikiSlug]);
      return;
    }

    const FEATURED_WIKI_SLUGS = [
      "james-allen-hanson",
      "virginia-albright-hanson",
      "graeson-herbert-parsons",
      "beatrice-lorraine-tulk",
      "louis-hebert",
      "william-brewster",
      "hans-ole-hanson",
      "richard-warren",
    ];
    const featuredArticles = FEATURED_WIKI_SLUGS.map((slug) => wikiBySlug[slug]).filter(Boolean);

    const q = (state.wikiQuery || "").trim().toLowerCase();
    const isUnfiltered = !q && state.wikiKind === "all" && state.wikiBranch === "all";
    const filtered = wikiArticles.filter((a) => {
      if (state.wikiKind !== "all" && a.kind !== state.wikiKind) return false;
      if (state.wikiBranch !== "all" && a.branch !== state.wikiBranch) return false;
      if (q) {
        const hay = `${a.title} ${a.subtitle} ${a.lead} ${(a.era || "")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const bios = filtered.filter((a) => a.kind === "bio");
    const events = filtered.filter((a) => a.kind === "event");
    const biosAZ = [...bios].sort((a, b) => a.title.localeCompare(b.title));
    const eventsAZ = [...events].sort((a, b) => a.title.localeCompare(b.title));

    const cardHTML = (a) => `
      <button class="wiki-card" data-open-wiki="${esc(a.slug)}">
        ${a.image ? `<img class="wiki-card-img" src="${esc(a.image)}" alt="${esc(a.title)}" loading="lazy" />` : ""}
        <div class="wiki-card-body">
          <div class="wiki-card-kicker">
            <span class="swatch-dot" style="background:${branchAccent(a.branch)}"></span>
            <span class="wiki-kind-tag ${a.kind === "event" ? "event" : ""}">${a.kind === "event" ? "Historical Event" : "Biography"}</span>
            <span>${esc(a.era || "")}</span>
          </div>
          <h3 class="wiki-card-title">${esc(a.title)}</h3>
          <p class="wiki-card-lead">${esc(a.lead)}</p>
        </div>
      </button>
    `;

    const azRowHTML = (a) => `
      <button class="wiki-az-row" data-open-wiki="${esc(a.slug)}">
        <span class="swatch-dot" style="background:${branchAccent(a.branch)}"></span>
        <span class="wiki-az-main">
          <span class="wiki-az-title">${esc(a.title)}</span>
          ${a.subtitle ? `<span class="wiki-az-sub">${esc(truncate(a.subtitle, 72))}</span>` : ""}
        </span>
        ${a.era ? `<span class="wiki-az-era">${esc(a.era)}</span>` : ""}
      </button>
    `;

    let bodyHTML = "";
    if (!filtered.length) {
      bodyHTML = `<p style="color:var(--ink-3);font-size:15px;padding:24px 0">No wiki articles match that filter yet.</p>`;
    } else if (state.wikiViewMode === "featured" && isUnfiltered) {
      bodyHTML = `
        <div class="wiki-section-heading">Start Here — Featured Highlights (${featuredArticles.length})</div>
        <div class="wiki-grid">${featuredArticles.map(cardHTML).join("")}</div>
        ${
          biosAZ.length
            ? `<div class="wiki-section-heading">Complete Directory · Ancestor Biographies (A–Z) (${biosAZ.length})</div>
               <div class="wiki-az-grid">${biosAZ.map(azRowHTML).join("")}</div>`
            : ""
        }
        ${
          eventsAZ.length
            ? `<div class="wiki-section-heading">Complete Directory · Historical Context &amp; Events (A–Z) (${eventsAZ.length})</div>
               <div class="wiki-az-grid">${eventsAZ.map(azRowHTML).join("")}</div>`
            : ""
        }
      `;
    } else if (state.wikiViewMode === "index") {
      bodyHTML = `
        ${
          biosAZ.length
            ? `<div class="wiki-section-heading">Biographies (A–Z) (${biosAZ.length})</div>
               <div class="wiki-az-grid">${biosAZ.map(azRowHTML).join("")}</div>`
            : ""
        }
        ${
          eventsAZ.length
            ? `<div class="wiki-section-heading">Historical Events (A–Z) (${eventsAZ.length})</div>
               <div class="wiki-az-grid">${eventsAZ.map(azRowHTML).join("")}</div>`
            : ""
        }
      `;
    } else {
      bodyHTML = `
        ${
          bios.length
            ? `<div class="wiki-section-heading">Ancestor Biographies (${bios.length})</div>
               <div class="wiki-grid">${bios.map(cardHTML).join("")}</div>`
            : ""
        }
        ${
          events.length
            ? `<div class="wiki-section-heading">Historical Context &amp; Events (${events.length})</div>
               <div class="wiki-grid">${events.map(cardHTML).join("")}</div>`
            : ""
        }
      `;
    }

    container.innerHTML = `
      <header class="wiki-header">
        <div class="wiki-eyebrow">Hanson · Parsons Encyclopedia</div>
        <h1>Family History Wiki</h1>
        <p class="wiki-header-sub">
          In-depth biographies of notable ancestors paired with the historical events, migrations, and worlds they lived through.
        </p>
      </header>

      <div class="wiki-toolbar">
        <div class="wiki-filter-group">
          <button class="wiki-pill ${state.wikiViewMode === "featured" ? "active" : ""}" data-wiki-view="featured">Highlights</button>
          <button class="wiki-pill ${state.wikiViewMode === "index" ? "active" : ""}" data-wiki-view="index">A–Z Index</button>
        </div>
        <div class="wiki-filter-group">
          <button class="wiki-pill ${state.wikiKind === "all" ? "active" : ""}" data-wiki-kind="all">All (${wikiArticles.length})</button>
          <button class="wiki-pill ${state.wikiKind === "bio" ? "active" : ""}" data-wiki-kind="bio">Biographies (${wikiArticles.filter((w) => w.kind === "bio").length})</button>
          <button class="wiki-pill ${state.wikiKind === "event" ? "active" : ""}" data-wiki-kind="event">Historical Events (${wikiArticles.filter((w) => w.kind === "event").length})</button>
        </div>
        <div class="wiki-filter-group">
          ${["all", "hanson", "albright", "parsons", "tulk"]
            .map((b) => `<button class="wiki-pill ${state.wikiBranch === b ? "active" : ""}" data-wiki-branch="${b}">${esc(branches[b]?.short || b)}</button>`)
            .join("")}
        </div>
        <input id="wikiSearchInput" class="wiki-search-input" type="search" placeholder="Filter wiki articles…" value="${esc(state.wikiQuery || "")}" />
      </div>

      ${bodyHTML}
    `;

    container.querySelectorAll("[data-wiki-view]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.wikiViewMode = btn.dataset.wikiView;
        renderWikiView();
      })
    );
    container.querySelectorAll("[data-wiki-kind]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.wikiKind = btn.dataset.wikiKind;
        renderWikiView();
      })
    );
    container.querySelectorAll("[data-wiki-branch]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.wikiBranch = btn.dataset.wikiBranch;
        renderWikiView();
      })
    );
    const searchEl = document.getElementById("wikiSearchInput");
    if (searchEl) {
      searchEl.addEventListener("input", (e) => {
        state.wikiQuery = e.target.value;
        const pos = e.target.selectionStart;
        renderWikiView();
        const next = document.getElementById("wikiSearchInput");
        if (next) {
          next.focus();
          next.setSelectionRange(pos, pos);
        }
      });
    }
  }

  function renderWikiArticle(container, a) {
    const person = a.personId ? people[a.personId] : null;
    const conf = person ? person.confidence || { grade: "B", label: "Strong", detail: "" } : null;
    const relEvents = (a.relatedEvents || []).map((s) => wikiBySlug[s]).filter(Boolean);
    const relBios = (a.relatedBios || []).map((s) => wikiBySlug[s]).filter(Boolean);
    const affected = (a.affectedPeople || []).map((pid) => people[pid]).filter(Boolean);
    const refs = (a.sourceIds || []).map((sid) => sources[sid]).filter(Boolean);

    const tocItems = [
      ...(a.sections || []).map((s) => ({ id: `wiki-sec-${s.id}`, label: s.heading })),
      ...(relEvents.length ? [{ id: "wiki-sec-events", label: "Historical Context" }] : []),
      ...(affected.length ? [{ id: "wiki-sec-affected", label: "Family Members Who Lived Through This" }] : []),
      ...(refs.length ? [{ id: "wiki-sec-refs", label: "Primary Sources & References" }] : []),
    ];

    container.innerHTML = `
      <div class="wiki-breadcrumb">
        <button class="wiki-pill" data-open-wiki="">← All Wiki Articles</button>
        <div class="wiki-card-kicker">
          <span class="swatch-dot" style="background:${branchAccent(a.branch)}"></span>
          <span class="wiki-kind-tag ${a.kind === "event" ? "event" : ""}">${a.kind === "event" ? "Historical Event" : "Ancestor Biography"}</span>
          <span>${esc(branches[a.branch]?.label || "")}</span>
        </div>
      </div>

      <header class="wiki-article-header">
        <h1>${esc(a.title)}</h1>
        <p class="wiki-article-sub">${esc(a.subtitle || "")}</p>
      </header>

      <div class="wiki-article-layout">
        <article class="wiki-main">
          <p class="wiki-lead">${esc(a.lead)}</p>

          ${
            tocItems.length > 1
              ? `<nav class="wiki-toc" aria-label="Contents">
                   <div class="wiki-toc-title">Contents</div>
                   <ol>
                     ${tocItems.map((it) => `<li><a href="#${esc(it.id)}" data-wiki-toc="${esc(it.id)}">${esc(it.label)}</a></li>`).join("")}
                   </ol>
                 </nav>`
              : ""
          }

          ${(a.sections || [])
            .map(
              (s) => `
            <section class="wiki-section" id="wiki-sec-${esc(s.id)}">
              <h2>${esc(s.heading)}</h2>
              ${(s.paragraphs || []).map((p) => `<p>${esc(p)}</p>`).join("")}
              ${
                s.quote
                  ? `<blockquote class="book-quote">
                       <p>“${esc(s.quote.text)}”</p>
                       <footer>— ${esc(s.quote.cite)}</footer>
                     </blockquote>`
                  : ""
              }
            </section>`
            )
            .join("")}

          ${
            relEvents.length
              ? `<section class="wiki-section" id="wiki-sec-events">
                   <h2>Historical Context</h2>
                   <div class="wiki-chip-row">
                     ${relEvents
                       .map(
                         (ev) => `<button class="person-chip-light" data-open-wiki="${esc(ev.slug)}"><span class="swatch-dot" style="background:${branchAccent(ev.branch)}"></span><strong>Event:</strong> ${esc(ev.title)} →</button>`
                       )
                       .join("")}
                   </div>
                 </section>`
              : ""
          }

          ${
            relBios.length
              ? `<section class="wiki-section">
                   <h2>Related Biographies</h2>
                   <div class="wiki-chip-row">
                     ${relBios
                       .map(
                         (rb) => `<button class="person-chip-light" data-open-wiki="${esc(rb.slug)}"><span class="swatch-dot" style="background:${branchAccent(rb.branch)}"></span>${esc(rb.title)} →</button>`
                       )
                       .join("")}
                   </div>
                 </section>`
              : ""
          }

          ${
            affected.length
              ? `<section class="wiki-section" id="wiki-sec-affected">
                   <h2>Family Members Who Lived Through This</h2>
                   <div class="wiki-chip-row">
                     ${affected
                       .map((p) => {
                         const wb = wikiByPersonId[p.id];
                         return wb
                           ? `<button class="person-chip-light" data-open-wiki="${esc(wb.slug)}"><span class="swatch-dot" style="background:${branchAccent(p.branch)}"></span>${esc(p.name)} <em>(Wiki Bio)</em></button>`
                           : `<button class="person-chip-light" data-jump-tree-person="${p.id}"><span class="swatch-dot" style="background:${branchAccent(p.branch)}"></span>${esc(p.name)}</button>`;
                       })
                       .join("")}
                   </div>
                 </section>`
              : ""
          }

          ${
            refs.length
              ? `<section class="wiki-section" id="wiki-sec-refs">
                   <h2>Primary Sources &amp; References</h2>
                   <ol class="wiki-ref-list">
                     ${refs
                       .map(
                         (src) => `<li><strong>${esc(src.title)}</strong>${src.publ ? ` — <em>${esc(src.publ)}</em>` : ""}</li>`
                       )
                       .join("")}
                   </ol>
                 </section>`
              : ""
          }
        </article>

        <aside class="wiki-infobox" aria-label="Quick Facts">
          <div class="wiki-infobox-head">
            <div class="wiki-infobox-name">${esc(a.title)}</div>
            <div class="wiki-infobox-era">${esc(a.era || "")}</div>
          </div>
          ${a.image ? `<img class="wiki-infobox-img" src="${esc(a.image)}" alt="${esc(a.title)}" />` : ""}
          ${a.imageCaption ? `<div class="wiki-infobox-cap">${esc(a.imageCaption)}</div>` : ""}
          <table class="wiki-infobox-table">
            <tbody>
              ${(a.infobox || [])
                .map((row) => `<tr><th>${esc(row.label)}</th><td>${esc(row.value)}</td></tr>`)
                .join("")}
              ${
                conf
                  ? `<tr><th>Audit Grade</th><td><span class="conf-badge grade-${esc(conf.grade)}">Grade ${esc(conf.grade)} · ${esc(conf.label)}</span></td></tr>`
                  : ""
              }
            </tbody>
          </table>
          ${
            person
              ? `<div class="wiki-infobox-actions">
                   <button class="btn-dark" style="width:100%" data-jump-tree-person="${person.id}">View in Family Tree →</button>
                 </div>`
              : ""
          }
        </aside>
      </div>
    `;

    container.querySelectorAll("[data-wiki-toc]").forEach((link) =>
      link.addEventListener("click", (e) => {
        e.preventDefault();
        document.getElementById(link.dataset.wikiToc)?.scrollIntoView({ behavior: "smooth" });
      })
    );
  }

  // =========================================================================
  // INTERACTIVE "HOW ARE WE RELATED?" CONNECTION FINDER
  // =========================================================================
  const CONN_PRESETS = [
    { label: "★ Double Mayflower (Graeson ↔ Elder Brewster)", a: "I3", b: "I48" },
    { label: "⚓ Triple Pinchard's Island (Lorraine ↔ John Norris Sr.)", a: "I4", b: "I100" },
    { label: "💍 2nd Cousins (George Tulk ↔ Clara Davis)", a: "I66", b: "I67" },
    { label: "⛰ 1658 Norway Bailiff (Jim ↔ Halvor Eivindsson)", a: "I1", b: "I114" },
  ];

  let connectInitialized = false;

  function initConnectModal() {
    if (connectInitialized) return;
    connectInitialized = true;
    const selA = document.getElementById("connPersonA");
    const selB = document.getElementById("connPersonB");
    const presetsEl = document.getElementById("connPresets");
    if (!selA || !selB || !presetsEl) return;

    const sorted = Object.values(people).sort((x, y) => {
      if ((x.minGen ?? 99) !== (y.minGen ?? 99)) return (x.minGen ?? 99) - (y.minGen ?? 99);
      return (x.name || "").localeCompare(y.name || "");
    });
    const optsHTML = sorted
      .map((p) => `<option value="${p.id}">${esc(p.name)}${shortYears(p) ? " (" + shortYears(p) + ")" : ""}</option>`)
      .join("");
    selA.innerHTML = optsHTML;
    selB.innerHTML = optsHTML;
    selA.value = "I3";
    selB.value = "I48";

    presetsEl.innerHTML = CONN_PRESETS.map(
      (pr, i) => `<button class="conn-preset-btn" data-conn-preset="${i}">${esc(pr.label)}</button>`
    ).join("");

    selA.addEventListener("change", renderConnectionResults);
    selB.addEventListener("change", renderConnectionResults);
    document.getElementById("connSwapBtn")?.addEventListener("click", () => {
      const tmp = selA.value;
      selA.value = selB.value;
      selB.value = tmp;
      renderConnectionResults();
    });
    presetsEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-conn-preset]");
      if (!btn) return;
      const pr = CONN_PRESETS[Number(btn.dataset.connPreset)];
      if (!pr) return;
      selA.value = pr.a;
      selB.value = pr.b;
      renderConnectionResults();
    });
  }

  function openConnectModal(pair) {
    initConnectModal();
    if (pair && pair.length === 2) {
      document.getElementById("connPersonA").value = pair[0];
      document.getElementById("connPersonB").value = pair[1];
    }
    document.getElementById("connectOverlay")?.classList.remove("hidden");
    renderConnectionResults();
  }

  function closeConnectModal() {
    document.getElementById("connectOverlay")?.classList.add("hidden");
  }

  function ordinal(n) {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function directAncestorLabel(steps, sex) {
    if (steps === 1) return sex === "M" ? "Father" : sex === "F" ? "Mother" : "Parent";
    if (steps === 2) return sex === "M" ? "Grandfather" : sex === "F" ? "Grandmother" : "Grandparent";
    if (steps === 3) return sex === "M" ? "Great-Grandfather" : sex === "F" ? "Great-Grandmother" : "Great-Grandparent";
    return `${ordinal(steps - 2)} Great-${sex === "M" ? "Grandfather" : sex === "F" ? "Grandmother" : "Grandparent"}`;
  }

  function cousinLabel(dA, dB) {
    if (dA === 1 && dB === 1) return "Siblings";
    const minD = Math.min(dA, dB);
    const diff = Math.abs(dA - dB);
    if (minD === 1) {
      if (diff === 1) return "Aunt / Uncle & Niece / Nephew";
      if (diff === 2) return "Great-Aunt / Great-Uncle";
      return `${ordinal(diff - 1)} Great-Aunt / Uncle`;
    }
    const deg = minD - 1;
    if (diff === 0) return `${ordinal(deg)} Cousins`;
    const rem = diff === 1 ? "once removed" : diff === 2 ? "twice removed" : `${diff}× removed`;
    return `${ordinal(deg)} Cousins ${rem}`;
  }

  function findDirectedAncestorPaths(descId, ancId, maxPaths = 6) {
    const results = [];
    function dfs(cur, path) {
      if (results.length >= maxPaths || path.length > 16) return;
      if (cur === ancId) {
        results.push([...path]);
        return;
      }
      const pList = parentsOf[cur]?.parents || [];
      for (const par of pList) {
        if (!path.includes(par)) {
          path.push(par);
          dfs(par, path);
          path.pop();
        }
      }
    }
    dfs(descId, [descId]);
    return results;
  }

  function getAncestorDistanceMap(startId) {
    const dist = { [startId]: 0 };
    const parentTrace = {};
    const q = [startId];
    while (q.length) {
      const cur = q.shift();
      const d = dist[cur];
      for (const par of parentsOf[cur]?.parents || []) {
        if (dist[par] === undefined) {
          dist[par] = d + 1;
          parentTrace[par] = cur;
          q.push(par);
        }
      }
    }
    return { dist, parentTrace };
  }

  function traceToAncestor(startId, ancId, parentTrace) {
    const chain = [];
    let cur = ancId;
    while (cur && cur !== startId) {
      chain.push(cur);
      cur = parentTrace[cur];
    }
    chain.push(startId);
    return chain.reverse();
  }

  function findShortestUndirectedPath(idA, idB) {
    const visited = new Set([idA]);
    const prev = {};
    const q = [idA];
    while (q.length) {
      const cur = q.shift();
      if (cur === idB) {
        const path = [];
        let x = idB;
        while (x) {
          path.push(x);
          x = prev[x];
        }
        return path.reverse();
      }
      const neighbors = [
        ...(parentsOf[cur]?.parents || []),
        ...(childrenOf[cur] || []),
        ...(spousesOf[cur] || []).map((s) => s.id),
      ];
      for (const nb of neighbors) {
        if (!visited.has(nb)) {
          visited.add(nb);
          prev[nb] = cur;
          q.push(nb);
        }
      }
    }
    return null;
  }

  function renderConnPill(pid, isLca = false) {
    const p = people[pid];
    if (!p) return "";
    return `<button class="conn-node-pill ${isLca ? "lca" : ""}" data-conn-jump="${pid}"><span class="swatch-dot" style="background:${branchAccent(p.branch)}"></span>${esc(p.name)}</button>`;
  }

  function renderConnectionResults() {
    const idA = document.getElementById("connPersonA")?.value;
    const idB = document.getElementById("connPersonB")?.value;
    const host = document.getElementById("connResults");
    if (!host || !people[idA] || !people[idB]) return;

    const pA = people[idA];
    const pB = people[idB];

    if (idA === idB) {
      host.innerHTML = `<div class="conn-summary-banner"><h3 class="conn-summary-title">Same Person</h3><p class="conn-summary-sub">Choose two different people to trace their ancestral paths or shared relatives.</p></div>`;
      return;
    }

    // 1. Direct ancestor/descendant (supports multiple converging lines!)
    const aToB = findDirectedAncestorPaths(idA, idB);
    const bToA = aToB.length ? [] : findDirectedAncestorPaths(idB, idA);
    const directPaths = aToB.length ? aToB : bToA;
    if (directPaths.length) {
      const desc = aToB.length ? pA : pB;
      const anc = aToB.length ? pB : pA;
      const minSteps = Math.min(...directPaths.map((x) => x.length - 1));
      const rel = directAncestorLabel(minSteps, anc.sex);
      host.innerHTML = `
        <div class="conn-summary-banner">
          <h3 class="conn-summary-title">${esc(anc.name)} is ${esc(desc.name)}’s ${esc(rel)}</h3>
          <p class="conn-summary-sub">
            ${directPaths.length > 1 ? `<strong>${directPaths.length} distinct verified bloodlines</strong> connect them across ${minSteps} generations.` : `Connected by a direct verified line spanning ${minSteps} ${minSteps === 1 ? "generation" : "generations"}.`}
          </p>
        </div>
        ${directPaths
          .map(
            (path, i) => `
          <div class="conn-path-card">
            <div class="conn-path-label">${directPaths.length > 1 ? `Lineage Path ${i + 1}` : "Direct Ancestral Line"} · ${path.length - 1} ${path.length - 1 === 1 ? "step" : "steps"}</div>
            <div class="conn-chain">${path.map((pid) => renderConnPill(pid, pid === anc.id)).join(" → ")}</div>
          </div>`
          )
          .join("")}`;
      return;
    }

    // 2. Common blood ancestors (Siblings, Cousins, Aunts/Uncles)
    const mapA = getAncestorDistanceMap(idA);
    const mapB = getAncestorDistanceMap(idB);
    const shared = Object.keys(mapA.dist).filter((k) => mapB.dist[k] !== undefined);
    if (shared.length) {
      shared.sort((x, y) => mapA.dist[x] + mapB.dist[x] - (mapA.dist[y] + mapB.dist[y]));
      const bestSum = mapA.dist[shared[0]] + mapB.dist[shared[0]];
      const topLCAs = shared.filter((k) => mapA.dist[k] + mapB.dist[k] === bestSum).slice(0, 2);
      const primary = topLCAs[0];
      const dA = mapA.dist[primary];
      const dB = mapB.dist[primary];
      const rel = cousinLabel(dA, dB);
      const lcaNames = topLCAs.map((k) => people[k]?.name).filter(Boolean).join(" & ");

      const chainA = traceToAncestor(idA, primary, mapA.parentTrace);
      const chainB = traceToAncestor(idB, primary, mapB.parentTrace);

      host.innerHTML = `
        <div class="conn-summary-banner">
          <h3 class="conn-summary-title">${esc(rel)}</h3>
          <p class="conn-summary-sub">${esc(pA.name)} and ${esc(pB.name)} share common ancestor${topLCAs.length > 1 ? "s" : ""} <strong>${esc(lcaNames)}</strong>.</p>
        </div>
        <div class="conn-path-card">
          <div class="conn-path-label">From ${esc(pA.name)} to ${esc(people[primary].name)} (${dA} ${dA === 1 ? "gen" : "gens"})</div>
          <div class="conn-chain">${chainA.map((pid) => renderConnPill(pid, pid === primary)).join(" → ")}</div>
        </div>
        <div class="conn-path-card">
          <div class="conn-path-label">From ${esc(pB.name)} to ${esc(people[primary].name)} (${dB} ${dB === 1 ? "gen" : "gens"})</div>
          <div class="conn-chain">${chainB.map((pid) => renderConnPill(pid, pid === primary)).join(" → ")}</div>
        </div>`;
      return;
    }

    // 3. Undirected family-graph connection (via marriage / in-laws)
    const uPath = findShortestUndirectedPath(idA, idB);
    if (uPath) {
      const isSpouse = uPath.length === 2 && (spousesOf[idA] || []).some((s) => s.id === idB);
      host.innerHTML = `
        <div class="conn-summary-banner">
          <h3 class="conn-summary-title">${isSpouse ? "Married Couple" : `Connected by Marriage (${uPath.length - 1} steps)`}</h3>
          <p class="conn-summary-sub">${esc(pA.name)} and ${esc(pB.name)} connect through the family graph shown below.</p>
        </div>
        <div class="conn-path-card">
          <div class="conn-path-label">Family Connection Chain</div>
          <div class="conn-chain">${uPath.map((pid) => renderConnPill(pid, false)).join(" ↔ ")}</div>
        </div>`;
      return;
    }

    // 4. Separate grandparent branches (e.g., paternal vs maternal before marriage)
    host.innerHTML = `
      <div class="conn-summary-banner">
        <h3 class="conn-summary-title">Separate Ancestral Branches</h3>
        <p class="conn-summary-sub">${esc(pA.name)} (${esc((branches[pA.branch] || branches.all).short)}) and ${esc(pB.name)} (${esc((branches[pB.branch] || branches.all).short)}) come from two independent family lines that converged in the modern generation.</p>
      </div>`;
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
      if (e.target.closest(".index-sib-toggle")) return;
      const op = e.target.closest("[data-open-person]");
      if (op) {
        const pid = op.dataset.openPerson;
        openProfileSheet(pid, { centerInTree: state.view === "tree" });
        if (state.view === "tree" && state.treeMode !== "list") renderTreeView();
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
      const openConn = e.target.closest("[data-open-connect]");
      if (openConn) {
        const pair = openConn.dataset.openConnect.split(",").filter(Boolean);
        openConnectModal(pair.length === 2 ? pair : null);
        return;
      }
      const connJump = e.target.closest("[data-conn-jump]");
      if (connJump) {
        closeConnectModal();
        state.treeBranch = "all";
        state.treeHighlight = null;
        navigate("tree", { personId: connJump.dataset.connJump });
        return;
      }
      const openWiki = e.target.closest("[data-open-wiki]");
      if (openWiki) {
        const slug = openWiki.dataset.openWiki || null;
        navigate("wiki", { wikiSlug: slug });
        return;
      }
    });

    // Connection Finder controls
    document.getElementById("openConnectBtn")?.addEventListener("click", () => openConnectModal());
    document.getElementById("connectClose")?.addEventListener("click", closeConnectModal);
    document.getElementById("connectOverlay")?.addEventListener("click", (e) => {
      if (e.target.id === "connectOverlay") closeConnectModal();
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
        closeConnectModal();
        closeProfileSheet();
        document.getElementById("placeSheet").classList.add("hidden");
      }
    });

    window.addEventListener("hashchange", () => {
      const h = (window.location.hash || "#home").replace("#", "");
      const curHash = state.view === "wiki" && state.wikiSlug ? `wiki/${state.wikiSlug}` : state.view;
      if (h !== curHash) navigate(h);
    });

    window.addEventListener("resize", () => {
      if (state.view === "home") startHomeAtlas();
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
