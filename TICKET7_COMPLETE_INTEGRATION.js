/* =========================================================
   ✅ Ticket 7 완전 통합본 (Complete Integration)
   =========================================================
   
   📦 포함 내용:
   - PATCH 1: FNV-1a 해시 기반 안정적 ID (랜덤 제거)
   - PATCH 2: 커서 고정 줌 (진짜 anchor zoom)
   - PATCH 3: Window 리스너 누적 제거
   - PATCH 4: Restart 시 appState 보존
   - PATCH 5: Pan 조건 완화 (data-node 마커)
   - BONUS: 멀티라인 라벨, 툴팁, 가상 노드
   
   🎯 사용 방법:
   1. 기존 app.js에서 "Mindmap SVG Engine (Ticket 7)" 섹션 전체를 찾기
   2. safeText()부터 renderMindmapSVG()까지 통째로 교체
   3. views.result.init()의 btnRestart 핸들러도 교체
   
   ✅ 검증 체크리스트:
   - [ ] slugId에 Math.random() 없음
   - [ ] wheel 리스너에 worldX/worldY 계산
   - [ ] renderMindmapSVG 시작 시 removeEventListener
   - [ ] restart가 appState 필드 리셋만 수행
   - [ ] 노드에 data-node="1" 속성
   
   ========================================================= */


// ===============================
// Mindmap SVG Engine (Ticket 7)
// ===============================

// [A] SVG 텍스트 안전 처리 (innerHTML 금지, textContent만 사용)
function safeText(s) {
  if (s == null) return '';
  return String(s).replace(/\s+/g, ' ').trim();
}

// 중요도 점수
function importanceScore(imp) {
  if (imp === 'high') return 3;
  if (imp === 'medium') return 2;
  return 1;
}

// ✅ PATCH 1: FNV-1a 해시(고정 ID 생성용) - 랜덤 제거
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

// id 생성(안정적) ✅ random 제거
function slugId(prefix, s) {
  const base = safeText(s).toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')  // 유니코드 문자/숫자만 남기고 -
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${prefix}-${base || 'x'}-${hashStr(base)}`;
}

// [B] pointMap -> graph(nodes, links)
// Level 규칙:
// - brief: central + high
// - standard: central + high + medium
// - detail: central + all + 가상 노드(relatedConcepts에서 누락된 개념)
function buildMindmapGraph(pointMap, level) {
  const raw = Array.isArray(pointMap) ? pointMap : [];
  if (raw.length === 0) {
    return { nodes: [], links: [], centralId: null };
  }

  const centralRaw = raw.find(p => p && p.importance === 'high') || raw[0];

  const allow = (p) => {
    if (!p) return false;
    if (level === 'brief') return p.importance === 'high';
    if (level === 'standard') return p.importance === 'high' || p.importance === 'medium';
    return true; // detail: all
  };

  const conceptToId = new Map();
  const nodes = [];

  // 실제 노드 추가
  for (const p of raw) {
    if (!allow(p)) continue;
    const nid = p.id || slugId('p', p.concept || `node-${nodes.length}`);
    conceptToId.set(p.concept, nid);

    nodes.push({
      id: nid,
      concept: p.concept || '개념',
      definition: p.definition || '',
      importance: p.importance || 'low',
      relatedConcepts: Array.isArray(p.relatedConcepts) ? p.relatedConcepts.filter(Boolean) : [],
      isVirtual: false,
      x: 0,
      y: 0,
      r: 26
    });
  }

  const centralId = centralRaw.id || slugId('p', centralRaw.concept || 'central');
  if (!nodes.find(n => n.id === centralId)) {
    nodes.push({
      id: centralId,
      concept: centralRaw.concept || '중심',
      definition: centralRaw.definition || '',
      importance: 'high',
      relatedConcepts: [],
      isVirtual: false,
      x: 0,
      y: 0,
      r: 34
    });
  }

  // detail 모드: 가상 노드 추가
  if (level === 'detail') {
    const seen = new Set();
    for (const n of nodes) {
      if (!Array.isArray(n.relatedConcepts)) continue;
      for (const rc of n.relatedConcepts) {
        if (!rc || conceptToId.has(rc) || seen.has(rc)) continue;
        seen.add(rc);
        const vid = slugId('v', rc);
        conceptToId.set(rc, vid);
        nodes.push({
          id: vid,
          concept: rc,
          definition: '',
          importance: 'low',
          relatedConcepts: [],
          isVirtual: true,
          x: 0,
          y: 0,
          r: 26
        });
      }
    }
  }

  // 링크 생성
  const links = [];
  const linkSeen = new Set();

  // 중앙 노드 → 모든 노드 (hub 링크)
  for (const n of nodes) {
    if (n.id === centralId) continue;
    const key = `hub:${centralId}<->${n.id}`;
    if (!linkSeen.has(key)) {
      linkSeen.add(key);
      links.push({ source: centralId, target: n.id, kind: 'hub' });
    }
  }

  // detail 모드: relatedConcepts 링크
  if (level === 'detail') {
    for (const n of nodes) {
      if (!Array.isArray(n.relatedConcepts)) continue;
      for (const rc of n.relatedConcepts) {
        const targetId = conceptToId.get(rc);
        if (!targetId || targetId === n.id) continue;
        const key = [n.id, targetId].sort().join('<->');
        if (!linkSeen.has(key)) {
          linkSeen.add(key);
          links.push({ source: n.id, target: targetId, kind: 'rel' });
        }
      }
    }
  }

  return { nodes, links, centralId };
}

// [C] 방사형 레이아웃 + 충돌 완화
function radialLayout(graph, opts = {}) {
  const cfg = {
    centerX: opts.centerX || 0,
    centerY: opts.centerY || 0,
    baseRadius: opts.baseRadius || 150,
    ringGap: opts.ringGap || 130,
    nodeRadius: opts.nodeRadius || 26,
    centralRadius: opts.centralRadius || 34,
    ...opts
  };

  const nodes = graph.nodes || [];
  const links = graph.links || [];
  const centralId = graph.centralId;

  if (nodes.length === 0) return;

  const central = nodes.find(n => n.id === centralId);
  if (central) {
    central.x = cfg.centerX;
    central.y = cfg.centerY;
    central.r = cfg.centralRadius;
  }

  const others = nodes.filter(n => n.id !== centralId);
  if (others.length === 0) return;

  // 중요도별 크기
  for (const n of others) {
    const sc = importanceScore(n.importance);
    n.r = cfg.nodeRadius + (sc - 1) * 6;
  }

  // ring 배치
  const high = others.filter(n => n.importance === 'high');
  const med = others.filter(n => n.importance === 'medium');
  const low = others.filter(n => n.importance === 'low');

  const ring1 = [...high, ...med];
  const ring2 = low;

  function placeRing(arr, r) {
    if (arr.length === 0) return;
    const angleStep = (2 * Math.PI) / arr.length;
    arr.forEach((n, i) => {
      const angle = i * angleStep;
      n.x = cfg.centerX + Math.cos(angle) * r;
      n.y = cfg.centerY + Math.sin(angle) * r;
    });
  }

  placeRing(ring1, cfg.baseRadius);
  placeRing(ring2, cfg.baseRadius + cfg.ringGap);

  // 충돌 완화
  relaxLayout(nodes, links, {
    iterations: 90,
    linkStrength: 0.012,
    repulseStrength: 1100,
    padding: 10
  });
}

function relaxLayout(nodes, links, cfg = {}) {
  const iterations = cfg.iterations || 80;
  const linkStrength = cfg.linkStrength || 0.01;
  const repulseStrength = cfg.repulseStrength || 900;
  const padding = cfg.padding || 8;

  for (let iter = 0; iter < iterations; iter++) {
    // 링크 스프링
    for (const e of links) {
      const a = nodes.find(n => n.id === e.source);
      const b = nodes.find(n => n.id === e.target);
      if (!a || !b) continue;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const idealDist = a.r + b.r + 30;
      const force = (dist - idealDist) * linkStrength;

      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;

      a.x += fx * 0.5;
      a.y += fy * 0.5;
      b.x -= fx * 0.5;
      b.y -= fy * 0.5;
    }

    // 노드 간 반발
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const force = repulseStrength / (dist * dist);

        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;

        a.x -= fx;
        a.y -= fy;
        b.x += fx;
        b.y += fy;
      }
    }

    // 충돌 해결
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.max(0.1, Math.hypot(dx, dy));
        const ux = dx / dist;
        const uy = dy / dist;

        const minDist = a.r + b.r + padding;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.5;
          a.x -= ux * push;
          a.y -= uy * push;
          b.x += ux * push;
          b.y += uy * push;
        }
      }
    }
  }
}

// [D] SVG 렌더 + 인터랙션 (hover/click + 하단 패널)
function renderMindmapSVG(mountEl, graph, uiState) {
  mountEl.innerHTML = ''; // SVG는 재렌더 방식(간단/안정)

  const nodes = graph.nodes || [];
  const links = graph.links || [];
  const centralId = graph.centralId;

  if (!nodes.length) {
    const empty = document.createElement('div');
    empty.className = 'p-4 text-sm opacity-80';
    empty.textContent = '마인드맵 데이터가 없습니다.';
    mountEl.appendChild(empty);
    return;
  }

  // 컨테이너
  const wrap = document.createElement('div');
  wrap.className = 'w-full';
  mountEl.appendChild(wrap);

  // SVG
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '420');
  svg.setAttribute('viewBox', '-420 -260 840 520');
  svg.style.display = 'block';
  svg.style.borderRadius = '16px';
  svg.style.background = 'rgba(15, 23, 42, 0.35)';
  svg.style.border = '1px solid rgba(148, 163, 184, 0.2)';
  wrap.appendChild(svg);

  // ===== Pan/Zoom viewport group =====
  const gViewport = document.createElementNS(svg.namespaceURI, 'g');
  svg.appendChild(gViewport);

  const gLinks = document.createElementNS(svg.namespaceURI, 'g');
  const gNodes = document.createElementNS(svg.namespaceURI, 'g');
  gViewport.appendChild(gLinks);
  gViewport.appendChild(gNodes);

  // ===== Tooltip (SVG overlay) =====
  const gTooltip = document.createElementNS(svg.namespaceURI, 'g');
  svg.appendChild(gTooltip);

  let tooltipVisible = false;
  function showTooltip(x, y, title, desc) {
    gTooltip.innerHTML = '';
    tooltipVisible = true;

    const padX = 10, padY = 8;
    const maxW = 260;

    const text = document.createElementNS(svg.namespaceURI, 'text');
    text.setAttribute('x', x);
    text.setAttribute('y', y);
    text.setAttribute('fill', 'rgba(248,250,252,0.95)');
    text.setAttribute('font-size', '12');

    const t1 = document.createElementNS(svg.namespaceURI, 'tspan');
    t1.setAttribute('x', x);
    t1.setAttribute('dy', '0');
    t1.textContent = safeText(title).slice(0, 40);

    const t2 = document.createElementNS(svg.namespaceURI, 'tspan');
    t2.setAttribute('x', x);
    t2.setAttribute('dy', '16');
    t2.setAttribute('fill', 'rgba(226,232,240,0.9)');
    t2.textContent = safeText(desc).slice(0, 60);

    text.appendChild(t1);
    if (desc) text.appendChild(t2);

    gTooltip.appendChild(text);

    // bbox로 배경 사각형 생성
    const bbox = text.getBBox();
    const rect = document.createElementNS(svg.namespaceURI, 'rect');
    rect.setAttribute('x', bbox.x - padX);
    rect.setAttribute('y', bbox.y - padY);
    rect.setAttribute('rx', '10');
    rect.setAttribute('ry', '10');
    rect.setAttribute('width', Math.min(maxW, bbox.width + padX * 2));
    rect.setAttribute('height', bbox.height + padY * 2);
    rect.setAttribute('fill', 'rgba(15,23,42,0.92)');
    rect.setAttribute('stroke', 'rgba(148,163,184,0.35)');

    // rect를 text보다 아래로
    gTooltip.insertBefore(rect, text);
  }
  function hideTooltip() {
    if (!tooltipVisible) return;
    tooltipVisible = false;
    gTooltip.innerHTML = '';
  }

  const byId = new Map(nodes.map(n => [n.id, n]));

  // 하단 상세 패널
  const panel = document.createElement('div');
  panel.className = 'mt-3 p-4 rounded-2xl border border-slate-700/40 bg-slate-900/40';
  wrap.appendChild(panel);

  function setPanel(n) {
    if (!n) {
      panel.innerHTML = '';
      const p = document.createElement('div');
      p.className = 'text-sm opacity-80';
      p.textContent = '노드를 클릭하면 여기에서 정의/연결 개념을 볼 수 있습니다.';
      panel.appendChild(p);
      return;
    }

    panel.innerHTML = '';

    const title = document.createElement('div');
    title.className = 'text-base font-semibold';
    title.textContent = n.concept || '(개념)';
    panel.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'mt-1 text-xs opacity-80';
    meta.textContent = `${n.isVirtual ? '가상 노드 · ' : ''}중요도: ${n.importance || 'low'} · 연결: ${countNeighbors(n.id)}`;
    panel.appendChild(meta);

    const def = document.createElement('div');
    def.className = 'mt-3 text-sm leading-6';
    def.textContent = n.definition || '정의 정보가 없습니다.';
    panel.appendChild(def);

    const rel = document.createElement('div');
    rel.className = 'mt-3 text-xs opacity-90';
    const rc = Array.isArray(n.relatedConcepts) ? n.relatedConcepts.filter(Boolean) : [];
    rel.textContent = rc.length ? `관련 개념: ${rc.slice(0, 10).join(', ')}` : '관련 개념: 없음';
    panel.appendChild(rel);
  }

  function countNeighbors(id) {
    let c = 0;
    for (const e of links) if (e.source === id || e.target === id) c++;
    return c;
  }

  // 링크 path 생성(곡선 베지어)
  function linkPath(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;

    // 수직/수평 어느 쪽이든 살짝 휘게
    const norm = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / norm;
    const ny = dx / norm;

    // 중앙 연결은 덜 휘게, rel은 더 휘게
    const curve = (a.id === centralId || b.id === centralId) ? 18 : 32;

    const cx = mx + nx * curve;
    const cy = my + ny * curve;

    return `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`;
  }

  // 멀티라인 라벨 함수
  function wrapTextLines(str, maxCharsPerLine) {
    const s = safeText(str);
    if (!s) return [''];
    const words = s.split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? (cur + ' ' + w) : w;
      if (next.length <= maxCharsPerLine) {
        cur = next;
      } else {
        if (cur) lines.push(cur);
        // 단어가 너무 길면 잘라서 넣기
        if (w.length > maxCharsPerLine) {
          lines.push(w.slice(0, maxCharsPerLine));
          cur = w.slice(maxCharsPerLine);
        } else {
          cur = w;
        }
      }
    }
    if (cur) lines.push(cur);
    return lines.slice(0, 3); // 최대 3줄
  }

  function renderMultilineLabel(x, y, textStr, isCentral) {
    const label = document.createElementNS(svg.namespaceURI, 'text');
    label.setAttribute('x', x);
    label.setAttribute('y', y);
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('font-size', isCentral ? '13' : '12');
    label.setAttribute('fill', 'rgba(248, 250, 252, 0.95)');
    label.style.userSelect = 'none';

    const maxChars = isCentral ? 8 : 10; // 줄당 글자수(대략)
    const lines = wrapTextLines(textStr, maxChars);

    // 첫 줄을 위로 올려 중심 맞춤
    const startDy = (lines.length === 1) ? 5 : (lines.length === 2) ? -2 : -10;

    for (let i = 0; i < lines.length; i++) {
      const tspan = document.createElementNS(svg.namespaceURI, 'tspan');
      tspan.setAttribute('x', x);
      tspan.setAttribute('dy', i === 0 ? String(startDy) : '14');
      tspan.textContent = lines[i];
      label.appendChild(tspan);
    }
    return label;
  }

  // 스타일(색 지정 대신 opacity/lineWidth 중심)
  function applyLinkStyle(pathEl, kind) {
    pathEl.setAttribute('fill', 'none');
    pathEl.setAttribute('stroke', 'rgba(226, 232, 240, 0.35)');
    pathEl.setAttribute('stroke-width', kind === 'hub' ? '2' : '1.4');
  }

  function applyNodeStyle(circleEl, n, isSelected, isHovered) {
    const imp = n.importance || 'low';
    const baseOpacity = (imp === 'high') ? 0.95 : (imp === 'medium') ? 0.8 : 0.7;

    // stroke
    circleEl.setAttribute('stroke', 'rgba(226, 232, 240, 0.55)');
    circleEl.setAttribute('stroke-width', (n.id === centralId) ? '3' : '2');

    // fill(색은 고정하지 않고 톤만 유지: opacity 차이로 구분)
    circleEl.setAttribute('fill', 'rgba(59, 130, 246, 0.22)'); // 동일 톤
    circleEl.setAttribute('fill-opacity', String(baseOpacity));

    // 가상 노드: 회색 톤(동일 팔레트 내에서 opacity/채도만 낮춤)
    if (n.isVirtual) {
      circleEl.setAttribute('fill', 'rgba(148, 163, 184, 0.18)');
      circleEl.setAttribute('stroke', 'rgba(226, 232, 240, 0.35)');
    }

    if (isSelected) {
      circleEl.setAttribute('stroke', 'rgba(250, 204, 21, 0.95)');
      circleEl.setAttribute('stroke-width', '3.2');
    } else if (isHovered) {
      circleEl.setAttribute('stroke', 'rgba(125, 211, 252, 0.95)');
      circleEl.setAttribute('stroke-width', '3');
    }
  }

  // 상태
  let hoveredId = null;
  let selectedId = uiState && uiState.selectedMindmapNodeId ? uiState.selectedMindmapNodeId : null;

  // 렌더: links
  const linkEls = [];
  for (const e of links) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    if (!a || !b) continue;

    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('d', linkPath(a, b));
    applyLinkStyle(p, e.kind);

    // hover 강조(링크도 반응)
    p.addEventListener('mouseenter', () => {
      p.setAttribute('stroke', 'rgba(226, 232, 240, 0.7)');
      p.setAttribute('stroke-width', e.kind === 'hub' ? '2.6' : '2.0');
    });
    p.addEventListener('mouseleave', () => {
      applyLinkStyle(p, e.kind);
      syncHighlight();
    });

    gLinks.appendChild(p);
    linkEls.push({ el: p, edge: e });
  }

  // 렌더: nodes
  const nodeEls = new Map();

  for (const n of nodes) {
    const group = document.createElementNS(svg.namespaceURI, 'g');
    group.setAttribute('cursor', 'pointer');
    group.setAttribute('data-node', '1'); // ✅ PATCH 5: 이 g는 노드임

    // 클릭 영역(투명 큰 원)
    const hit = document.createElementNS(svg.namespaceURI, 'circle');
    hit.setAttribute('cx', n.x);
    hit.setAttribute('cy', n.y);
    hit.setAttribute('r', Math.max(22, n.r + 10));
    hit.setAttribute('fill', 'transparent');

    const c = document.createElementNS(svg.namespaceURI, 'circle');
    c.setAttribute('cx', n.x);
    c.setAttribute('cy', n.y);
    c.setAttribute('r', n.r);

    const isCentral = (n.id === centralId);
    const t = renderMultilineLabel(n.x, n.y, n.concept || '개념', isCentral);

    // 이벤트 (툴팁 + 강조)
    group.addEventListener('mouseenter', () => {
      hoveredId = n.id;
      // 툴팁 위치: 노드 오른쪽 위
      const tx = n.x + 18;
      const ty = n.y - 18;
      const desc = n.definition ? n.definition : (n.isVirtual ? '가상 노드(관련 개념)' : '');
      showTooltip(tx, ty, n.concept || '개념', desc);
      syncHighlight();
    });
    group.addEventListener('mouseleave', () => {
      hoveredId = null;
      hideTooltip();
      syncHighlight();
    });
    group.addEventListener('click', () => {
      selectedId = n.id;
      if (uiState) uiState.selectedMindmapNodeId = n.id;
      setPanel(n);
      syncHighlight();
    });

    group.appendChild(hit);
    group.appendChild(c);
    group.appendChild(t);
    gNodes.appendChild(group);

    nodeEls.set(n.id, { group, circle: c, text: t, node: n });
  }

  function isNeighbor(aId, bId) {
    for (const e of links) {
      if ((e.source === aId && e.target === bId) || (e.source === bId && e.target === aId)) return true;
    }
    return false;
  }

  function syncHighlight() {
    for (const [id, obj] of nodeEls) {
      const isSel = id === selectedId;
      const isHov = id === hoveredId;

      applyNodeStyle(obj.circle, obj.node, isSel, isHov);

      // 비선택/비호버 상태에서 약간 흐리게(선택이 있을 때만)
      if (selectedId && !isSel && !isNeighbor(id, selectedId)) {
        obj.group.setAttribute('opacity', '0.35');
      } else if (hoveredId && !isHov && !isNeighbor(id, hoveredId)) {
        obj.group.setAttribute('opacity', '0.55');
      } else {
        obj.group.setAttribute('opacity', '1');
      }
    }

    // 링크도 강조/흐림
    for (const { el, edge } of linkEls) {
      const activeA = selectedId || hoveredId;
      if (!activeA) {
        // 기본
        applyLinkStyle(el, edge.kind);
        el.setAttribute('opacity', '1');
      } else {
        const touched = (edge.source === activeA || edge.target === activeA);
        el.setAttribute('opacity', touched ? '1' : '0.25');
        if (touched) {
          el.setAttribute('stroke', 'rgba(226, 232, 240, 0.75)');
          el.setAttribute('stroke-width', edge.kind === 'hub' ? '2.6' : '2.0');
        } else {
          applyLinkStyle(el, edge.kind);
        }
      }
    }
  }

  // ===== Pan / Zoom state =====
  const viewState = uiState._mindmapViewState || (uiState._mindmapViewState = {
    scale: 1,
    tx: 0,
    ty: 0
  });

  // ✅ PATCH 3: 기존 window 리스너 누적 방지
  if (uiState && uiState._mmMove) window.removeEventListener('mousemove', uiState._mmMove);
  if (uiState && uiState._mmUp) window.removeEventListener('mouseup', uiState._mmUp);

  let isPanning = false;
  let panStart = { x: 0, y: 0, tx: 0, ty: 0 };

  function applyTransform() {
    gViewport.setAttribute('transform', `translate(${viewState.tx} ${viewState.ty}) scale(${viewState.scale})`);
  }

  applyTransform();

  // 좌표 변환: client -> SVG(viewBox) 좌표
  function clientToSvgPoint(clientX, clientY) {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const inv = ctm.inverse();
    const sp = pt.matrixTransform(inv);
    return { x: sp.x, y: sp.y };
  }

  // ✅ PATCH 5: Pan 시작 조건 완화(노드만 예외 처리)
  svg.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;

    // ✅ 노드 위에서는 pan 시작 금지 (클릭/선택이 우선)
    const target = e.target;
    if (target && target.closest && target.closest('[data-node="1"]')) {
      return;
    }

    // tooltip 위에서도 pan 시작 금지(선택 사항)
    if (target && target.closest && target.closest('g') === gTooltip) {
      return;
    }

    isPanning = true;
    panStart = { x: e.clientX, y: e.clientY, tx: viewState.tx, ty: viewState.ty };
    hideTooltip();
  });

  // ✅ PATCH 3: window mousemove/mouseup 리스너 등록 방식
  const mmMove = (e) => {
    if (!isPanning) return;
    e.preventDefault(); // ✅ PATCH 5: 드래그 중 텍스트 선택 방지
    const dx = e.clientX - panStart.x;
    const dy = e.clientY - panStart.y;
    viewState.tx = panStart.tx + dx;
    viewState.ty = panStart.ty + dy;
    applyTransform();
  };

  const mmUp = () => {
    isPanning = false;
  };

  if (uiState) {
    uiState._mmMove = mmMove;
    uiState._mmUp = mmUp;
  }

  window.addEventListener('mousemove', mmMove);
  window.addEventListener('mouseup', mmUp);

  // ✅ PATCH 2: wheel zoom "커서 고정" 정확 구현
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();

    const delta = Math.sign(e.deltaY);
    const zoomFactor = (delta > 0) ? 0.92 : 1.08;
    const newScale = Math.min(2.2, Math.max(0.6, viewState.scale * zoomFactor));
    if (newScale === viewState.scale) return;

    // 커서 좌표 -> SVG 좌표(viewBox 기준)
    const p = clientToSvgPoint(e.clientX, e.clientY);

    // transform: translate(tx,ty) scale(s)
    // world = (p - t)/s
    const worldX = (p.x - viewState.tx) / viewState.scale;
    const worldY = (p.y - viewState.ty) / viewState.scale;

    viewState.scale = newScale;

    // t' = p - world*s'
    viewState.tx = p.x - worldX * viewState.scale;
    viewState.ty = p.y - worldY * viewState.scale;

    applyTransform();
  }, { passive: false });

  // 초기 패널
  if (selectedId && byId.has(selectedId)) setPanel(byId.get(selectedId));
  else setPanel(null);

  // 초기 스타일 동기화
  syncHighlight();
}


/* =========================================================
   ✅ PATCH 4: Restart 핸들러 교체용 코드
   =========================================================
   views.result.init() 내부의 btnRestart 핸들러를 아래로 교체하세요.
   ========================================================= */

/*
if (btnRestart) {
  btnRestart.addEventListener('click', () => {
    // ✅ PATCH 4: appState 재할당 금지: 필드만 초기화(스키마/불변조건 유지)
    appState.inputText = '';
    appState.matrixData = null;
    appState.quizData = null;
    appState.currentQuizIndex = 0;
    appState.quizAnswers = [];
    appState.summaryLevel = 'standard';
    appState.displayMode = 'summary';
    appState.expandedNodes = new Set();
    appState.selectedMindmapNodeId = null;

    // pan/zoom 상태도 초기화 원하면
    delete appState._mindmapViewState;

    // 누적 리스너 핸들러도 초기화(안전)
    if (appState._mmMove) window.removeEventListener('mousemove', appState._mmMove);
    if (appState._mmUp) window.removeEventListener('mouseup', appState._mmUp);
    delete appState._mmMove;
    delete appState._mmUp;

    navManager.navHome();
  });
}
*/


/* =========================================================
   ✅ 검증 체크리스트 (10초 확인법)
   ========================================================= */

// [ ] 1. slugId에 Math.random() 없음 → hashStr 사용
// [ ] 2. wheel 리스너에서 worldX/worldY 계산 후 tx/ty 업데이트
// [ ] 3. renderMindmapSVG 시작 시 removeEventListener 호출
// [ ] 4. restart가 appState = {} 재할당이 아니라 필드 리셋
// [ ] 5. 노드 그룹에 data-node="1" 속성 존재
// [ ] 6. mmMove에 e.preventDefault() 존재
// [ ] 7. pan 조건에 closest('[data-node="1"]') 체크


/* =========================================================
   ✅ 사용 예시 (Result View init)
   ========================================================= */

/*
views.result.init = function() {
  // ... (기존 코드)
  
  // 마인드맵 렌더링
  if (appState.displayMode === 'mindmap') {
    const mount = document.getElementById('mindmap-svg-mount');
    if (mount && appState.matrixData?.pointMap) {
      const graph = buildMindmapGraph(appState.matrixData.pointMap, appState.summaryLevel);
      radialLayout(graph, { baseRadius: 150, ringGap: 130 });
      renderMindmapSVG(mount, graph, appState);
    }
  }
  
  // ... (기존 코드)
}
*/


/* =========================================================
   END OF TICKET 7 COMPLETE INTEGRATION
   ========================================================= */
