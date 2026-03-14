/**
 * UX Canvas — Figma-inspired design tool for Drupal 11
 */
(function (Drupal, drupalSettings, once) {
  'use strict';

  Drupal.behaviors.uxCanvas = {
    attach: function (context) {
      once('ux-canvas', '#ux-canvas-app', context).forEach(function () {
        UXCanvas.init();
      });
    }
  };

  const UXCanvas = {
    // State
    elements: [],
    selected: null,
    tool: 'select',
    zoom: 1,
    panX: 0,
    panY: 0,
    isDrawing: false,
    isDragging: false,
    isResizing: false,
    isPanning: false,
    drawStart: null,
    dragStart: null,
    history: [],
    historyIndex: -1,
    currentDesignId: null,
    idCounter: 0,
    freehandPoints: [],
    spaceDown: false,

    // DOM refs
    svg: null,
    layer: null,
    overlay: null,
    wrap: null,

    init() {
      this.svg = document.getElementById('uxc-canvas');
      this.layer = document.getElementById('uxc-layer-main');
      this.overlay = document.getElementById('uxc-selection-overlay');
      this.wrap = document.getElementById('uxc-canvas-wrap');

      if (!this.svg) return;

      this.bindTools();
      this.bindCanvas();
      this.bindPanel();
      this.bindTopbar();
      this.bindComponents();
      this.bindKeyboard();
      this.bindModal();
      this.bindExport();
      this.saveHistory();

      // Auto-load if URL has ?load=ID
      const params = new URLSearchParams(window.location.search);
      if (params.get('load')) {
        this.loadDesign(parseInt(params.get('load')));
      }
    },

    // ── ID helper ──
    nextId() { return 'el_' + (++this.idCounter) + '_' + Date.now(); },

    // ── Tool buttons ──
    bindTools() {
      document.querySelectorAll('.uxc-tool[data-tool]').forEach(btn => {
        btn.addEventListener('click', () => {
          this.setTool(btn.dataset.tool);
        });
      });
    },

    setTool(tool) {
      this.tool = tool;
      document.querySelectorAll('.uxc-tool').forEach(b => b.classList.remove('active'));
      const btn = document.querySelector(`.uxc-tool[data-tool="${tool}"]`);
      if (btn) btn.classList.add('active');
      this.svg.style.cursor = tool === 'select' ? 'default' :
        tool === 'text' ? 'text' : 'crosshair';
      if (tool === 'component') {
        document.querySelector('.uxc-tab[data-tab="components"]').click();
      }
    },

    // ── Canvas events ──
    bindCanvas() {
      const svg = this.svg;
      const wrap = this.wrap;

      svg.addEventListener('mousedown', e => this.onMouseDown(e));
      window.addEventListener('mousemove', e => this.onMouseMove(e));
      window.addEventListener('mouseup', e => this.onMouseUp(e));
      svg.addEventListener('dblclick', e => this.onDblClick(e));

      // Zoom wheel
      wrap.addEventListener('wheel', e => {
        e.preventDefault();
        const delta = e.deltaY > 0 ? -0.1 : 0.1;
        this.setZoom(this.zoom + delta, e);
      }, { passive: false });

      // Middle mouse pan
      svg.addEventListener('mousemove', e => {
        if (this.isPanning) {
          this.panX += e.movementX;
          this.panY += e.movementY;
          this.applyTransform();
        }
      });

      // Image drop
      wrap.addEventListener('dragover', e => e.preventDefault());
      wrap.addEventListener('drop', e => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (file && file.type.startsWith('image/')) {
          this.addImageFromFile(file, this.clientToSvg(e.clientX, e.clientY));
        }
      });
    },

    clientToSvg(cx, cy) {
      const rect = this.svg.getBoundingClientRect();
      return {
        x: (cx - rect.left - this.panX) / this.zoom,
        y: (cy - rect.top - this.panY) / this.zoom
      };
    },

    onMouseDown(e) {
      if (e.button === 1 || (e.button === 0 && this.spaceDown)) {
        this.isPanning = true;
        e.preventDefault();
        return;
      }
      if (e.button !== 0) return;

      const pt = this.clientToSvg(e.clientX, e.clientY);

      if (this.tool === 'select') {
        const hit = this.hitTest(pt);
        if (hit) {
          this.selectElement(hit);
          this.isDragging = true;
          this.dragStart = { x: pt.x - hit.x, y: pt.y - hit.y, el: hit };
        } else {
          this.selectElement(null);
          // Marquee select start
          this.isDrawing = true;
          this.drawStart = pt;
          this.drawMarquee(pt, pt);
        }
        return;
      }

      if (this.tool === 'pen') {
        if (!this.isDrawing) {
          this.isDrawing = true;
          this.freehandPoints = [pt];
          this.drawStart = pt;
        }
        return;
      }

      this.isDrawing = true;
      this.drawStart = pt;
    },

    onMouseMove(e) {
      if (this.isPanning) return;
      const pt = this.clientToSvg(e.clientX, e.clientY);

      if (this.isDragging && this.selected && this.dragStart) {
        const el = this.selected;
        el.x = pt.x - this.dragStart.x;
        el.y = pt.y - this.dragStart.y;
        this.renderElement(el);
        this.updateSelectionOverlay(el);
        this.updatePanelValues(el);
        return;
      }

      if (this.isResizing && this.selected) {
        const el = this.selected;
        el.w = Math.max(10, pt.x - el.x);
        el.h = Math.max(10, pt.y - el.y);
        this.renderElement(el);
        this.updateSelectionOverlay(el);
        this.updatePanelValues(el);
        return;
      }

      if (!this.isDrawing || !this.drawStart) return;

      const start = this.drawStart;

      if (this.tool === 'select') {
        this.drawMarquee(start, pt);
        return;
      }

      if (this.tool === 'pen') {
        this.freehandPoints.push(pt);
        this.previewFreehand();
        return;
      }

      // Preview shape
      this.previewShape(start, pt);
    },

    onMouseUp(e) {
      if (this.isPanning) { this.isPanning = false; return; }
      if (e.button !== 0) return;

      const pt = this.clientToSvg(e.clientX, e.clientY);

      if (this.isDragging) {
        this.isDragging = false;
        this.saveHistory();
        return;
      }

      if (this.isResizing) {
        this.isResizing = false;
        this.saveHistory();
        return;
      }

      if (!this.isDrawing || !this.drawStart) return;
      this.isDrawing = false;

      const start = this.drawStart;
      this.drawStart = null;

      // Marquee select
      if (this.tool === 'select') {
        this.clearOverlay();
        this.marqueeSelect(start, pt);
        return;
      }

      if (this.tool === 'pen') {
        if (this.freehandPoints.length > 1) {
          this.commitFreehand();
        }
        this.freehandPoints = [];
        return;
      }

      if (this.tool === 'text') {
        this.startTextEdit(start, pt);
        return;
      }

      if (this.tool === 'image') {
        this.triggerImagePicker(start, pt);
        return;
      }

      const w = Math.abs(pt.x - start.x);
      const h = Math.abs(pt.y - start.y);
      if (w < 4 && h < 4) return;

      const x = Math.min(start.x, pt.x);
      const y = Math.min(start.y, pt.y);

      this.addElement(this.tool, x, y, w, h);
    },

    onDblClick(e) {
      const pt = this.clientToSvg(e.clientX, e.clientY);
      const hit = this.hitTest(pt);
      if (hit && hit.type === 'text') {
        this.openTextEditor(hit);
      }
    },

    // ── Preview while drawing ──
    previewShape(start, pt) {
      let preview = document.getElementById('uxc-preview');
      if (!preview) {
        preview = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        preview.id = 'uxc-preview';
        preview.setAttribute('fill', 'rgba(108,99,255,0.15)');
        preview.setAttribute('stroke', '#6c63ff');
        preview.setAttribute('stroke-width', '1.5');
        preview.setAttribute('stroke-dasharray', '4 3');
        this.overlay.appendChild(preview);
      }
      const x = Math.min(start.x, pt.x);
      const y = Math.min(start.y, pt.y);
      const w = Math.abs(pt.x - start.x);
      const h = Math.abs(pt.y - start.y);
      preview.setAttribute('x', x);
      preview.setAttribute('y', y);
      preview.setAttribute('width', w);
      preview.setAttribute('height', h);
    },

    previewFreehand() {
      let preview = document.getElementById('uxc-freehand-preview');
      if (!preview) {
        preview = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        preview.id = 'uxc-freehand-preview';
        preview.setAttribute('fill', 'none');
        preview.setAttribute('stroke', '#6c63ff');
        preview.setAttribute('stroke-width', '2');
        preview.setAttribute('stroke-linecap', 'round');
        this.overlay.appendChild(preview);
      }
      preview.setAttribute('points', this.freehandPoints.map(p => `${p.x},${p.y}`).join(' '));
    },

    drawMarquee(a, b) {
      let m = document.getElementById('uxc-marquee');
      if (!m) {
        m = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        m.id = 'uxc-marquee';
        m.setAttribute('class', 'uxc-selection-box');
        this.overlay.appendChild(m);
      }
      m.setAttribute('x', Math.min(a.x, b.x));
      m.setAttribute('y', Math.min(a.y, b.y));
      m.setAttribute('width', Math.abs(b.x - a.x));
      m.setAttribute('height', Math.abs(b.y - a.y));
    },

    marqueeSelect(a, b) {
      const x1 = Math.min(a.x, b.x), y1 = Math.min(a.y, b.y);
      const x2 = Math.max(a.x, b.x), y2 = Math.max(a.y, b.y);
      const hits = this.elements.filter(el => el.x >= x1 && el.y >= y1 && (el.x + (el.w || 0)) <= x2 && (el.y + (el.h || 0)) <= y2);
      if (hits.length === 1) this.selectElement(hits[0]);
    },

    // ── Add elements ──
    addElement(type, x, y, w, h, opts) {
      const defaults = {
        id: this.nextId(),
        type,
        x, y,
        w: w || 120,
        h: h || 60,
        fill: '#4a90d9',
        fillOpacity: 1,
        stroke: 'none',
        strokeWidth: 1,
        opacity: 1,
        rotation: 0,
        radius: 0,
        label: '',
      };
      const el = Object.assign(defaults, opts || {});

      if (type === 'text') {
        el.fill = 'none';
        el.stroke = 'none';
        el.text = opts?.text || 'Text';
        el.fontSize = opts?.fontSize || 16;
        el.fontFamily = opts?.fontFamily || 'Inter, sans-serif';
        el.textColor = opts?.textColor || '#000000';
        el.fontWeight = opts?.fontWeight || 'normal';
        el.fontStyle = opts?.fontStyle || 'normal';
        el.textAnchor = opts?.textAnchor || 'start';
      }

      if (type === 'line' || type === 'arrow') {
        el.x2 = opts?.x2 || (x + w);
        el.y2 = opts?.y2 || (y + h);
        el.fill = 'none';
        el.stroke = '#000000';
      }

      if (type === 'image') {
        el.href = opts?.href || '';
      }

      this.elements.push(el);
      this.renderElement(el);
      this.selectElement(el);
      this.updateLayersList();
      this.saveHistory();

      // Remove preview
      const p = document.getElementById('uxc-preview');
      if (p) p.remove();

      return el;
    },

    // ── Render ──
    renderElement(el) {
      let node = document.getElementById('svgel_' + el.id);
      const isNew = !node;

      const transform = `rotate(${el.rotation || 0}, ${el.x + (el.w || 0) / 2}, ${el.y + (el.h || 0) / 2})`;

      if (el.type === 'rect' || el.type === 'frame') {
        if (isNew) { node = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); this.layer.appendChild(node); }
        node.setAttribute('x', el.x);
        node.setAttribute('y', el.y);
        node.setAttribute('width', el.w);
        node.setAttribute('height', el.h);
        node.setAttribute('rx', el.radius || 0);
        node.setAttribute('fill', el.fill);
        node.setAttribute('fill-opacity', el.fillOpacity ?? 1);
        node.setAttribute('stroke', el.stroke === 'none' ? 'none' : el.stroke);
        node.setAttribute('stroke-width', el.strokeWidth);
        node.setAttribute('opacity', el.opacity ?? 1);
        node.setAttribute('transform', transform);
        if (el.type === 'frame') {
          node.setAttribute('fill', el.fill === '#4a90d9' ? 'rgba(255,255,255,0.05)' : el.fill);
          node.setAttribute('stroke', '#6c63ff');
          node.setAttribute('stroke-dasharray', '6 3');
        }
      }
      else if (el.type === 'ellipse') {
        if (isNew) { node = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse'); this.layer.appendChild(node); }
        node.setAttribute('cx', el.x + el.w / 2);
        node.setAttribute('cy', el.y + el.h / 2);
        node.setAttribute('rx', el.w / 2);
        node.setAttribute('ry', el.h / 2);
        node.setAttribute('fill', el.fill);
        node.setAttribute('fill-opacity', el.fillOpacity ?? 1);
        node.setAttribute('stroke', el.stroke === 'none' ? 'none' : el.stroke);
        node.setAttribute('stroke-width', el.strokeWidth);
        node.setAttribute('opacity', el.opacity ?? 1);
        node.setAttribute('transform', transform);
      }
      else if (el.type === 'line' || el.type === 'arrow') {
        if (isNew) { node = document.createElementNS('http://www.w3.org/2000/svg', 'line'); this.layer.appendChild(node); }
        node.setAttribute('x1', el.x); node.setAttribute('y1', el.y);
        node.setAttribute('x2', el.x2); node.setAttribute('y2', el.y2);
        node.setAttribute('stroke', el.stroke === 'none' ? '#000000' : el.stroke);
        node.setAttribute('stroke-width', el.strokeWidth || 2);
        node.setAttribute('opacity', el.opacity ?? 1);
        if (el.type === 'arrow') node.setAttribute('marker-end', 'url(#arrowhead)');
      }
      else if (el.type === 'text') {
        if (isNew) { node = document.createElementNS('http://www.w3.org/2000/svg', 'text'); this.layer.appendChild(node); }
        node.setAttribute('x', el.x);
        node.setAttribute('y', el.y + (el.fontSize || 16));
        node.setAttribute('font-size', el.fontSize || 16);
        node.setAttribute('font-family', el.fontFamily || 'Inter, sans-serif');
        node.setAttribute('font-weight', el.fontWeight || 'normal');
        node.setAttribute('font-style', el.fontStyle || 'normal');
        node.setAttribute('fill', el.textColor || '#000000');
        node.setAttribute('text-anchor', el.textAnchor || 'start');
        node.setAttribute('opacity', el.opacity ?? 1);
        node.setAttribute('transform', transform);
        node.textContent = el.text || '';
        // Measure bounding box
        const bbox = node.getBBox ? node.getBBox() : { width: 80, height: 20 };
        el.w = Math.max(bbox.width || 80, 10);
        el.h = Math.max(bbox.height || 20, 10);
      }
      else if (el.type === 'image') {
        if (isNew) { node = document.createElementNS('http://www.w3.org/2000/svg', 'image'); this.layer.appendChild(node); }
        node.setAttribute('x', el.x);
        node.setAttribute('y', el.y);
        node.setAttribute('width', el.w);
        node.setAttribute('height', el.h);
        node.setAttribute('href', el.href);
        node.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        node.setAttribute('opacity', el.opacity ?? 1);
        node.setAttribute('transform', transform);
      }
      else if (el.type === 'pen') {
        if (isNew) { node = document.createElementNS('http://www.w3.org/2000/svg', 'polyline'); this.layer.appendChild(node); }
        node.setAttribute('points', el.points);
        node.setAttribute('fill', 'none');
        node.setAttribute('stroke', el.stroke === 'none' ? '#000000' : el.stroke);
        node.setAttribute('stroke-width', el.strokeWidth || 2);
        node.setAttribute('stroke-linecap', 'round');
        node.setAttribute('stroke-linejoin', 'round');
        node.setAttribute('opacity', el.opacity ?? 1);
      }

      if (node) {
        node.id = 'svgel_' + el.id;
        node.dataset.elid = el.id;
        node.style.cursor = 'move';
        node.addEventListener('mousedown', (ev) => {
          if (this.tool === 'select') {
            ev.stopPropagation();
            this.selectElement(el);
            this.isDragging = true;
            const pt = this.clientToSvg(ev.clientX, ev.clientY);
            this.dragStart = { x: pt.x - el.x, y: pt.y - el.y, el };
          }
        });
      }
    },

    commitFreehand() {
      const pts = this.freehandPoints;
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
      const x = Math.min(...xs), y = Math.min(...ys);
      const w = Math.max(...xs) - x || 10;
      const h = Math.max(...ys) - y || 10;
      const pointsStr = pts.map(p => `${p.x},${p.y}`).join(' ');
      const el = this.addElement('pen', x, y, w, h, {
        points: pointsStr,
        stroke: '#000000',
        strokeWidth: 2,
      });
      const p = document.getElementById('uxc-freehand-preview');
      if (p) p.remove();
    },

    // ── Text ──
    startTextEdit(start, pt) {
      const x = Math.min(start.x, pt.x);
      const y = Math.min(start.y, pt.y);
      const w = Math.max(Math.abs(pt.x - start.x), 120);
      this.showTextInput(x, y, w, null);
    },

    showTextInput(x, y, w, existingEl) {
      const editor = document.getElementById('uxc-text-editor');
      const svgRect = this.svg.getBoundingClientRect();
      editor.style.display = 'block';
      editor.style.left = (x * this.zoom + this.panX + svgRect.left) + 'px';
      editor.style.top = (y * this.zoom + this.panY + svgRect.top) + 'px';
      editor.style.width = ((w || 120) * this.zoom) + 'px';
      editor.style.fontSize = ((existingEl?.fontSize || 16) * this.zoom) + 'px';
      editor.value = existingEl?.text || '';
      editor.focus();

      const commit = () => {
        const val = editor.value.trim();
        if (val) {
          if (existingEl) {
            existingEl.text = val;
            this.renderElement(existingEl);
            this.updateLayersList();
          } else {
            this.addElement('text', x, y, w || 120, 40, { text: val });
          }
          this.saveHistory();
        }
        editor.style.display = 'none';
        editor.removeEventListener('blur', commit);
      };
      editor.addEventListener('blur', commit);
    },

    openTextEditor(el) {
      this.showTextInput(el.x, el.y, el.w, el);
    },

    // ── Image ──
    triggerImagePicker(start, end) {
      const input = document.getElementById('uxc-image-input');
      const x = Math.min(start.x, end.x);
      const y = Math.min(start.y, end.y);
      const w = Math.max(Math.abs(end.x - start.x), 200);
      const h = Math.max(Math.abs(end.y - start.y), 150);
      input.onchange = (e) => {
        const file = e.target.files[0];
        if (file) this.addImageFromFile(file, { x, y }, w, h);
        input.value = '';
      };
      input.click();
    },

    addImageFromFile(file, pos, w, h) {
      const reader = new FileReader();
      reader.onload = (e) => {
        this.addElement('image', pos.x, pos.y, w || 200, h || 150, { href: e.target.result });
      };
      reader.readAsDataURL(file);
    },

    // ── Selection ──
    selectElement(el) {
      this.selected = el;
      this.clearOverlay();
      if (el) {
        this.drawSelectionHandles(el);
        this.showPanel(el);
      } else {
        this.hidePanel();
      }
    },

    clearOverlay() {
      while (this.overlay.firstChild) this.overlay.removeChild(this.overlay.firstChild);
    },

    drawSelectionHandles(el) {
      const { x, y, w, h } = this.getElBounds(el);

      // Selection rect
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('class', 'uxc-selection-rect');
      rect.setAttribute('x', x - 2);
      rect.setAttribute('y', y - 2);
      rect.setAttribute('width', (w || 0) + 4);
      rect.setAttribute('height', (h || 0) + 4);
      this.overlay.appendChild(rect);

      // Handles
      const handles = [
        { cx: x, cy: y, cursor: 'nwse-resize' },
        { cx: x + w / 2, cy: y, cursor: 'ns-resize' },
        { cx: x + w, cy: y, cursor: 'nesw-resize' },
        { cx: x + w, cy: y + h / 2, cursor: 'ew-resize' },
        { cx: x + w, cy: y + h, cursor: 'nwse-resize', resize: true },
        { cx: x + w / 2, cy: y + h, cursor: 'ns-resize' },
        { cx: x, cy: y + h, cursor: 'nesw-resize' },
        { cx: x, cy: y + h / 2, cursor: 'ew-resize' },
      ];

      handles.forEach(h => {
        const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        c.setAttribute('cx', h.cx);
        c.setAttribute('cy', h.cy);
        c.setAttribute('r', 4);
        c.setAttribute('class', 'uxc-handle');
        c.style.cursor = h.cursor;
        if (h.resize) {
          c.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            this.isResizing = true;
            this.isDragging = false;
          });
        }
        this.overlay.appendChild(c);
      });
    },

    updateSelectionOverlay(el) {
      this.clearOverlay();
      if (el) this.drawSelectionHandles(el);
    },

    getElBounds(el) {
      if (el.type === 'line' || el.type === 'arrow') {
        const x = Math.min(el.x, el.x2 || el.x);
        const y = Math.min(el.y, el.y2 || el.y);
        return { x, y, w: Math.abs((el.x2 || el.x) - el.x), h: Math.abs((el.y2 || el.y) - el.y) };
      }
      return { x: el.x, y: el.y, w: el.w || 0, h: el.h || 0 };
    },

    hitTest(pt) {
      for (let i = this.elements.length - 1; i >= 0; i--) {
        const el = this.elements[i];
        const b = this.getElBounds(el);
        if (pt.x >= b.x - 4 && pt.x <= b.x + b.w + 4 && pt.y >= b.y - 4 && pt.y <= b.y + b.h + 4) {
          return el;
        }
      }
      return null;
    },

    // ── Panel ──
    bindPanel() {
      // Tab switching
      document.querySelectorAll('.uxc-tab').forEach(tab => {
        tab.addEventListener('click', () => {
          document.querySelectorAll('.uxc-tab').forEach(t => t.classList.remove('active'));
          document.querySelectorAll('.uxc-tab-content').forEach(c => c.classList.remove('active'));
          tab.classList.add('active');
          document.getElementById('uxc-tab-' + tab.dataset.tab)?.classList.add('active');
        });
      });

      // Property inputs
      const bind = (id, cb) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => { if (this.selected) { cb(el.value); this.renderElement(this.selected); this.updateSelectionOverlay(this.selected); } });
      };

      bind('prop-x', v => this.selected.x = parseFloat(v) || 0);
      bind('prop-y', v => this.selected.y = parseFloat(v) || 0);
      bind('prop-w', v => this.selected.w = parseFloat(v) || 10);
      bind('prop-h', v => this.selected.h = parseFloat(v) || 10);
      bind('prop-rotate', v => this.selected.rotation = parseFloat(v) || 0);
      bind('prop-fill', v => this.selected.fill = v);
      bind('prop-fill-opacity', v => this.selected.fillOpacity = parseFloat(v) / 100);
      bind('prop-stroke', v => this.selected.stroke = v);
      bind('prop-stroke-width', v => this.selected.strokeWidth = parseFloat(v) || 0);
      bind('prop-radius', v => this.selected.radius = parseFloat(v) || 0);
      bind('prop-text-color', v => { if (this.selected) this.selected.textColor = v; });
      bind('prop-font-size', v => { if (this.selected) this.selected.fontSize = parseFloat(v) || 16; });
      bind('prop-font-family', v => { if (this.selected) this.selected.fontFamily = v; });

      const opacityInput = document.getElementById('prop-opacity');
      const opacityVal = document.getElementById('prop-opacity-val');
      if (opacityInput) {
        opacityInput.addEventListener('input', () => {
          if (this.selected) {
            this.selected.opacity = parseFloat(opacityInput.value) / 100;
            opacityVal.textContent = opacityInput.value + '%';
            this.renderElement(this.selected);
          }
        });
      }

      // Style buttons (bold, italic, align)
      document.querySelectorAll('.uxc-style-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          if (!this.selected || this.selected.type !== 'text') return;
          if (btn.dataset.style === 'bold') {
            this.selected.fontWeight = this.selected.fontWeight === 'bold' ? 'normal' : 'bold';
            btn.classList.toggle('active', this.selected.fontWeight === 'bold');
          }
          if (btn.dataset.style === 'italic') {
            this.selected.fontStyle = this.selected.fontStyle === 'italic' ? 'normal' : 'italic';
            btn.classList.toggle('active', this.selected.fontStyle === 'italic');
          }
          if (btn.dataset.align) {
            this.selected.textAnchor = btn.dataset.align;
            document.querySelectorAll('[data-align]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
          }
          this.renderElement(this.selected);
        });
      });

      // Actions
      document.getElementById('prop-delete')?.addEventListener('click', () => this.deleteSelected());
      document.getElementById('prop-duplicate')?.addEventListener('click', () => this.duplicateSelected());
      document.getElementById('prop-bring-front')?.addEventListener('click', () => this.bringToFront());
      document.getElementById('prop-send-back')?.addEventListener('click', () => this.sendToBack());
    },

    showPanel(el) {
      document.getElementById('uxc-no-selection').style.display = 'none';
      document.getElementById('uxc-properties').style.display = 'block';
      this.updatePanelValues(el);
      // Show/hide text props
      document.getElementById('prop-text-group').style.display = el.type === 'text' ? 'block' : 'none';
      document.getElementById('prop-fill-group').style.display = el.type === 'text' ? 'none' : 'flex';
    },

    hidePanel() {
      document.getElementById('uxc-no-selection').style.display = 'block';
      document.getElementById('uxc-properties').style.display = 'none';
    },

    updatePanelValues(el) {
      const set = (id, v) => { const n = document.getElementById(id); if (n) n.value = v; };
      set('prop-x', Math.round(el.x));
      set('prop-y', Math.round(el.y));
      set('prop-w', Math.round(el.w || 0));
      set('prop-h', Math.round(el.h || 0));
      set('prop-rotate', el.rotation || 0);
      set('prop-fill', el.fill && el.fill !== 'none' ? el.fill : '#4a90d9');
      set('prop-fill-opacity', Math.round((el.fillOpacity ?? 1) * 100));
      set('prop-stroke', el.stroke && el.stroke !== 'none' ? el.stroke : '#000000');
      set('prop-stroke-width', el.strokeWidth || 1);
      set('prop-radius', el.radius || 0);
      set('prop-opacity', Math.round((el.opacity ?? 1) * 100));
      const ov = document.getElementById('prop-opacity-val');
      if (ov) ov.textContent = Math.round((el.opacity ?? 1) * 100) + '%';
      if (el.type === 'text') {
        set('prop-text-color', el.textColor || '#000000');
        set('prop-font-size', el.fontSize || 16);
        set('prop-font-family', el.fontFamily || 'Inter, sans-serif');
      }
    },

    // ── Layers ──
    updateLayersList() {
      const list = document.getElementById('uxc-layers-list');
      if (!list) return;
      list.innerHTML = '';
      if (this.elements.length === 0) {
        list.innerHTML = '<p class="uxc-empty-hint">No layers yet. Start drawing!</p>';
        return;
      }
      [...this.elements].reverse().forEach(el => {
        const item = document.createElement('div');
        item.className = 'uxc-layer-item' + (this.selected?.id === el.id ? ' selected' : '');
        item.innerHTML = `<span class="uxc-layer-icon">${this.typeIcon(el.type)}</span><span>${el.label || el.type}${el.text ? ': ' + el.text.substring(0, 20) : ''}</span>`;
        item.addEventListener('click', () => this.selectElement(el));
        list.appendChild(item);
      });
    },

    typeIcon(type) {
      const icons = { rect: '▭', ellipse: '○', text: 'T', image: '🖼', line: '╱', arrow: '→', pen: '✏', frame: '⬜', component: '⊞' };
      return icons[type] || '◆';
    },

    // ── Components ──
    bindComponents() {
      document.querySelectorAll('.uxc-comp-item').forEach(item => {
        item.addEventListener('click', () => {
          this.addComponent(item.dataset.component);
        });
        item.addEventListener('dragstart', e => {
          e.dataTransfer.setData('component', item.dataset.component);
        });
      });

      this.wrap.addEventListener('drop', e => {
        const comp = e.dataTransfer.getData('component');
        if (comp) {
          const pt = this.clientToSvg(e.clientX, e.clientY);
          this.addComponent(comp, pt.x, pt.y);
        }
      });

      // Search
      document.getElementById('uxc-comp-search')?.addEventListener('input', e => {
        const q = e.target.value.toLowerCase();
        document.querySelectorAll('.uxc-comp-item').forEach(item => {
          item.style.display = item.querySelector('span').textContent.toLowerCase().includes(q) ? '' : 'none';
        });
      });
    },

    addComponent(name, cx, cy) {
      const x = cx || 100 + Math.random() * 200;
      const y = cy || 100 + Math.random() * 200;

      const map = {
        'navbar': () => {
          const g = this.addElement('rect', x, y, 600, 52, { fill: '#2c3e50', radius: 0, label: 'Navbar', stroke: 'none' });
          this.addElement('text', x + 16, y + 10, 80, 20, { text: '🌐 Brand', fontSize: 14, textColor: '#ffffff', label: 'Nav Brand' });
          this.addElement('text', x + 420, y + 16, 160, 20, { text: 'Home   About   Contact', fontSize: 12, textColor: '#ecf0f1', label: 'Nav Links' });
        },
        'hero': () => {
          this.addElement('rect', x, y, 600, 280, { fill: '#3498db', radius: 0, label: 'Hero BG' });
          this.addElement('text', x + 60, y + 80, 400, 50, { text: 'Welcome to Our Site', fontSize: 32, textColor: '#ffffff', fontWeight: 'bold', label: 'Hero Title' });
          this.addElement('text', x + 60, y + 148, 400, 30, { text: 'A short description of what we do.', fontSize: 16, textColor: 'rgba(255,255,255,0.85)', label: 'Hero Subtitle' });
          this.addElement('rect', x + 60, y + 200, 140, 44, { fill: '#ffffff', radius: 22, label: 'Hero CTA' });
          this.addElement('text', x + 82, y + 214, 100, 20, { text: 'Get Started', fontSize: 14, textColor: '#3498db', fontWeight: 'bold' });
        },
        'card': () => {
          this.addElement('rect', x, y, 220, 280, { fill: '#ffffff', stroke: '#e0e0e0', strokeWidth: 1, radius: 8, label: 'Card', fillOpacity: 1 });
          this.addElement('rect', x, y, 220, 120, { fill: '#bdc3c7', radius: 0, label: 'Card Image' });
          this.addElement('text', x + 14, y + 136, 180, 22, { text: 'Card Title', fontSize: 15, textColor: '#2c3e50', fontWeight: 'bold' });
          this.addElement('text', x + 14, y + 162, 180, 40, { text: 'Short description text goes here for the card content.', fontSize: 12, textColor: '#7f8c8d' });
          this.addElement('rect', x + 14, y + 230, 90, 32, { fill: '#3498db', radius: 4, label: 'Card Btn' });
          this.addElement('text', x + 28, y + 241, 60, 16, { text: 'Learn More', fontSize: 12, textColor: '#fff' });
        },
        'button-primary': () => {
          this.addElement('rect', x, y, 140, 44, { fill: '#3498db', radius: 6, label: 'Button' });
          this.addElement('text', x + 30, y + 13, 80, 18, { text: 'Click Me', fontSize: 14, textColor: '#ffffff', fontWeight: 'bold' });
        },
        'input-field': () => {
          this.addElement('rect', x, y, 240, 40, { fill: '#ffffff', stroke: '#bdc3c7', strokeWidth: 1, radius: 4, label: 'Input' });
          this.addElement('text', x + 12, y + 12, 200, 16, { text: 'Placeholder text…', fontSize: 13, textColor: '#95a5a6' });
        },
        'checkbox': () => {
          this.addElement('rect', x, y, 18, 18, { fill: '#3498db', radius: 3, label: 'Checkbox' });
          this.addElement('text', x + 2, y + 3, 14, 14, { text: '✓', fontSize: 13, textColor: '#ffffff', fontWeight: 'bold' });
          this.addElement('text', x + 26, y + 1, 120, 16, { text: 'Checkbox Label', fontSize: 13, textColor: '#2c3e50' });
        },
        'modal': () => {
          this.addElement('rect', x - 20, y - 20, 440, 340, { fill: 'rgba(0,0,0,0.5)', label: 'Modal Overlay' });
          this.addElement('rect', x, y, 400, 300, { fill: '#ffffff', radius: 8, stroke: '#e0e0e0', strokeWidth: 1, label: 'Modal Box' });
          this.addElement('text', x + 20, y + 20, 300, 24, { text: 'Modal Title', fontSize: 18, fontWeight: 'bold', textColor: '#2c3e50' });
          this.addElement('line', x, y + 54, 10, 10, { stroke: '#e0e0e0', strokeWidth: 1, x2: x + 400, y2: y + 54 });
          this.addElement('text', x + 20, y + 70, 360, 60, { text: 'Modal body content goes here. Add your message.', fontSize: 13, textColor: '#7f8c8d' });
          this.addElement('rect', x + 280, y + 248, 100, 36, { fill: '#3498db', radius: 4, label: 'Confirm Btn' });
          this.addElement('text', x + 308, y + 260, 60, 16, { text: 'Confirm', fontSize: 13, textColor: '#fff' });
          this.addElement('rect', x + 170, y + 248, 100, 36, { fill: '#ecf0f1', radius: 4, stroke: '#bdc3c7', strokeWidth: 1, label: 'Cancel Btn' });
          this.addElement('text', x + 205, y + 260, 40, 16, { text: 'Cancel', fontSize: 13, textColor: '#2c3e50' });
        },
        'sidebar': () => {
          this.addElement('rect', x, y, 200, 400, { fill: '#2c3e50', radius: 0, label: 'Sidebar' });
          ['Dashboard', 'Users', 'Settings', 'Reports', 'Help'].forEach((item, i) => {
            this.addElement('text', x + 20, y + 20 + i * 44, 160, 20, { text: item, fontSize: 13, textColor: i === 0 ? '#3498db' : '#bdc3c7' });
          });
        },
        'table': () => {
          this.addElement('rect', x, y, 500, 200, { fill: '#ffffff', stroke: '#e0e0e0', strokeWidth: 1, label: 'Table' });
          this.addElement('rect', x, y, 500, 36, { fill: '#f8f9fa', stroke: '#e0e0e0', strokeWidth: 1, label: 'Table Header' });
          ['Name', 'Email', 'Role', 'Status'].forEach((h, i) => {
            this.addElement('text', x + 14 + i * 120, y + 10, 100, 16, { text: h, fontSize: 12, textColor: '#2c3e50', fontWeight: 'bold' });
          });
          [['Alice', 'alice@site.com', 'Admin', 'Active'], ['Bob', 'bob@site.com', 'Editor', 'Active'], ['Carol', 'carol@site.com', 'Viewer', 'Inactive']].forEach((row, ri) => {
            row.forEach((cell, ci) => {
              this.addElement('text', x + 14 + ci * 120, y + 50 + ri * 40, 100, 16, { text: cell, fontSize: 12, textColor: '#555' });
            });
          });
        },
        'breadcrumb': () => {
          ['Home', '›', 'Products', '›', 'Item'].forEach((t, i) => {
            this.addElement('text', x + i * 60, y, 50, 16, { text: t, fontSize: 13, textColor: i % 2 === 0 ? '#3498db' : '#95a5a6' });
          });
        },
        'pagination': () => {
          ['‹', '1', '2', '3', '4', '5', '›'].forEach((p, i) => {
            const active = p === '2';
            this.addElement('rect', x + i * 38, y, 32, 32, { fill: active ? '#3498db' : '#ffffff', stroke: '#e0e0e0', strokeWidth: 1, radius: 4 });
            this.addElement('text', x + i * 38 + 9, y + 7, 14, 18, { text: p, fontSize: 13, textColor: active ? '#fff' : '#555' });
          });
        },
        'tabs': () => {
          ['Overview', 'Details', 'Reviews', 'FAQ'].forEach((t, i) => {
            const active = i === 0;
            this.addElement('rect', x + i * 110, y, 104, 38, { fill: active ? '#ffffff' : '#f8f9fa', stroke: active ? '#3498db' : '#e0e0e0', strokeWidth: active ? 2 : 1, radius: 0, label: t + ' Tab' });
            this.addElement('text', x + i * 110 + 18, y + 10, 80, 18, { text: t, fontSize: 13, textColor: active ? '#3498db' : '#7f8c8d', fontWeight: active ? 'bold' : 'normal' });
          });
        },
        'rect-rounded': () => { this.addElement('rect', x, y, 160, 80, { fill: '#9b59b6', radius: 16, label: 'Rounded Rect' }); },
        'circle': () => { this.addElement('ellipse', x, y, 80, 80, { fill: '#e74c3c', label: 'Circle' }); },
        'triangle': () => {
          const tri = this.addElement('rect', x, y, 80, 70, { fill: '#e67e22', label: 'Triangle' });
          // Use polygon for triangle
          const node = document.getElementById('svgel_' + tri.id);
          if (node) {
            node.remove();
            const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
            poly.id = 'svgel_' + tri.id;
            poly.dataset.elid = tri.id;
            poly.setAttribute('points', `${x+40},${y} ${x+80},${y+70} ${x},${y+70}`);
            poly.setAttribute('fill', '#e67e22');
            poly.style.cursor = 'move';
            this.layer.appendChild(poly);
          }
        },
        'star': () => {
          const el = this.addElement('rect', x, y, 80, 76, { fill: '#f1c40f', label: 'Star' });
          const node = document.getElementById('svgel_' + el.id);
          if (node) {
            node.remove();
            const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
            poly.id = 'svgel_' + el.id;
            poly.dataset.elid = el.id;
            const cx2 = x + 40, cy2 = y + 38;
            const pts = [];
            for (let i = 0; i < 10; i++) {
              const r = i % 2 === 0 ? 38 : 16;
              const angle = (i * Math.PI * 2 / 10) - Math.PI / 2;
              pts.push(`${cx2 + r * Math.cos(angle)},${cy2 + r * Math.sin(angle)}`);
            }
            poly.setAttribute('points', pts.join(' '));
            poly.setAttribute('fill', '#f1c40f');
            poly.style.cursor = 'move';
            this.layer.appendChild(poly);
          }
        },
        'heading-1': () => { this.addElement('text', x, y, 300, 48, { text: 'Heading 1', fontSize: 36, textColor: '#1a1a2e', fontWeight: 'bold', label: 'H1' }); },
        'heading-2': () => { this.addElement('text', x, y, 260, 36, { text: 'Heading 2', fontSize: 28, textColor: '#1a1a2e', fontWeight: 'bold', label: 'H2' }); },
        'body-text': () => { this.addElement('text', x, y, 320, 60, { text: 'Body text goes here. This is a sample paragraph.', fontSize: 14, textColor: '#444444', label: 'Body' }); },
        'label': () => { this.addElement('text', x, y, 100, 20, { text: 'Label', fontSize: 11, textColor: '#888888', label: 'Label' }); },
      };

      if (map[name]) map[name]();
      this.updateLayersList();
      this.setTool('select');
    },

    // ── Zoom / pan ──
    setZoom(z, e) {
      this.zoom = Math.min(Math.max(z, 0.1), 4);
      this.applyTransform();
      document.getElementById('uxc-zoom-label').textContent = Math.round(this.zoom * 100) + '%';
    },

    applyTransform() {
      this.layer.setAttribute('transform', `translate(${this.panX}, ${this.panY}) scale(${this.zoom})`);
      this.overlay.setAttribute('transform', `translate(${this.panX}, ${this.panY}) scale(${this.zoom})`);
    },

    // ── Topbar ──
    bindTopbar() {
      document.getElementById('uxc-zoom-in')?.addEventListener('click', () => this.setZoom(this.zoom + 0.1));
      document.getElementById('uxc-zoom-out')?.addEventListener('click', () => this.setZoom(this.zoom - 0.1));
      document.getElementById('uxc-zoom-fit')?.addEventListener('click', () => { this.zoom = 1; this.panX = 0; this.panY = 0; this.applyTransform(); document.getElementById('uxc-zoom-label').textContent = '100%'; });
      document.getElementById('uxc-undo')?.addEventListener('click', () => this.undo());
      document.getElementById('uxc-redo')?.addEventListener('click', () => this.redo());

      // Export menu toggle
      document.getElementById('uxc-export-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        document.getElementById('uxc-export-menu').classList.toggle('open');
      });
      document.addEventListener('click', () => document.getElementById('uxc-export-menu')?.classList.remove('open'));
    },

    // ── Export ──
    bindExport() {
      document.querySelectorAll('.uxc-export-item').forEach(btn => {
        btn.addEventListener('click', () => {
          document.getElementById('uxc-export-menu').classList.remove('open');
          this.export(btn.dataset.format);
        });
      });
    },

    export(format) {
      const title = document.getElementById('uxc-design-title')?.value || 'design';
      const svgEl = this.svg;

      // Get SVG source without grid
      const gridBg = document.getElementById('uxc-grid-bg');
      const origDisplay = gridBg ? gridBg.getAttribute('fill') : null;
      if (gridBg) gridBg.setAttribute('fill', 'white');

      const serializer = new XMLSerializer();
      let svgStr = serializer.serializeToString(svgEl);
      if (gridBg && origDisplay) gridBg.setAttribute('fill', origDisplay);

      if (format === 'svg') {
        const blob = new Blob([svgStr], { type: 'image/svg+xml' });
        this.downloadBlob(blob, title + '.svg');
        return;
      }

      // PNG / PDF via canvas
      const canvas = document.createElement('canvas');
      const rect = svgEl.getBoundingClientRect();
      canvas.width = rect.width * 2;
      canvas.height = rect.height * 2;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const img = new Image();
      const blob = new Blob([svgStr], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(blob);
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);

        if (format === 'png') {
          canvas.toBlob(b => this.downloadBlob(b, title + '.png'), 'image/png');
        } else if (format === 'pdf') {
          this.exportPDF(canvas, title);
        }
      };
      img.src = url;
    },

    exportPDF(canvas, title) {
      // Minimal PDF using canvas data URL
      const imgData = canvas.toDataURL('image/jpeg', 0.92);
      const w = canvas.width / 2;
      const h = canvas.height / 2;
      // PDF unit: pt (1pt = 1/72 inch, 1px ≈ 0.75pt)
      const pw = Math.round(w * 0.75);
      const ph = Math.round(h * 0.75);

      // Build a minimal PDF manually
      const lines = [
        '%PDF-1.4',
        '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
        '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
        `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${pw} ${ph}]/Contents 4 0 R/Resources<</XObject<</I1 5 0 R>>>>>>endobj`,
      ];

      // Image data
      const b64 = imgData.split(',')[1];
      const imgBytes = atob(b64);
      const imgLen = imgBytes.length;
      lines.push(`4 0 obj<</Length ${`q ${pw} 0 0 ${ph} 0 0 cm /I1 Do Q`.length}>>stream`);
      lines.push(`q ${pw} 0 0 ${ph} 0 0 cm /I1 Do Q`);
      lines.push('endstream\nendobj');
      lines.push(`5 0 obj<</Type/XObject/Subtype/Image/Width ${Math.round(w * 2)}/Height ${Math.round(h * 2)}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${imgLen}>>stream`);

      // Assemble PDF
      let pdfStr = lines.join('\n') + '\n';
      let binary = '';
      for (let i = 0; i < imgBytes.length; i++) binary += imgBytes[i];
      pdfStr += binary + '\nendstream\nendobj\n';

      const xref = pdfStr.length;
      pdfStr += `xref\n0 6\n0000000000 65535 f\n0000000009 00000 n\n0000000058 00000 n\n0000000115 00000 n\n0000000266 00000 n\n0000000${String(xref).padStart(9,'0')} 00000 n\ntrailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;

      // Fall back to opening in new tab (proper PDF libs require jsPDF)
      // For a clean PDF, use jsPDF if available, else do image download
      if (typeof window.jspdf !== 'undefined') {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: w > h ? 'landscape' : 'portrait', unit: 'px', format: [w, h] });
        doc.addImage(imgData, 'JPEG', 0, 0, w, h);
        doc.save(title + '.pdf');
      } else {
        // Fallback: open image in new tab with print dialog
        const win = window.open('', '_blank');
        win.document.write(`<html><head><title>${title}</title><style>body{margin:0}img{width:100%}@media print{@page{margin:0}}</style></head><body><img src="${imgData}" /><script>window.onload=()=>{window.print()}<\/script></body></html>`);
        win.document.close();
      }
      this.showToast('PDF exported!');
    },

    downloadBlob(blob, filename) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
      this.showToast(`Exported as ${filename}`);
    },

    // ── History (undo/redo) ──
    saveHistory() {
      const state = JSON.stringify(this.elements);
      if (this.historyIndex < this.history.length - 1) {
        this.history = this.history.slice(0, this.historyIndex + 1);
      }
      this.history.push(state);
      if (this.history.length > 50) this.history.shift();
      this.historyIndex = this.history.length - 1;
    },

    undo() {
      if (this.historyIndex <= 0) return;
      this.historyIndex--;
      this.restoreHistory();
    },

    redo() {
      if (this.historyIndex >= this.history.length - 1) return;
      this.historyIndex++;
      this.restoreHistory();
    },

    restoreHistory() {
      this.elements = JSON.parse(this.history[this.historyIndex]);
      this.redrawAll();
      this.selectElement(null);
      this.updateLayersList();
    },

    redrawAll() {
      this.layer.innerHTML = '';
      this.elements.forEach(el => this.renderElement(el));
    },

    // ── Element actions ──
    deleteSelected() {
      if (!this.selected) return;
      const node = document.getElementById('svgel_' + this.selected.id);
      if (node) node.remove();
      this.elements = this.elements.filter(e => e.id !== this.selected.id);
      this.selectElement(null);
      this.updateLayersList();
      this.saveHistory();
    },

    duplicateSelected() {
      if (!this.selected) return;
      const clone = JSON.parse(JSON.stringify(this.selected));
      clone.id = this.nextId();
      clone.x += 20;
      clone.y += 20;
      this.elements.push(clone);
      this.renderElement(clone);
      this.selectElement(clone);
      this.updateLayersList();
      this.saveHistory();
    },

    bringToFront() {
      if (!this.selected) return;
      this.elements = this.elements.filter(e => e.id !== this.selected.id);
      this.elements.push(this.selected);
      this.redrawAll();
      this.saveHistory();
    },

    sendToBack() {
      if (!this.selected) return;
      this.elements = this.elements.filter(e => e.id !== this.selected.id);
      this.elements.unshift(this.selected);
      this.redrawAll();
      this.saveHistory();
    },

    // ── Keyboard shortcuts ──
    bindKeyboard() {
      document.addEventListener('keydown', e => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

        if (e.key === ' ') { this.spaceDown = true; this.svg.style.cursor = 'grab'; e.preventDefault(); }
        if (e.key === 'Delete' || e.key === 'Backspace') this.deleteSelected();
        if (e.key === 'Escape') this.selectElement(null);
        if (e.ctrlKey || e.metaKey) {
          if (e.key === 'z') { e.preventDefault(); this.undo(); }
          if (e.key === 'y' || (e.shiftKey && e.key === 'z')) { e.preventDefault(); this.redo(); }
          if (e.key === 'd') { e.preventDefault(); this.duplicateSelected(); }
          if (e.key === 's') { e.preventDefault(); this.triggerSave(); }
        }
        // Tool shortcuts
        const tools = { v: 'select', r: 'rect', e: 'ellipse', l: 'line', a: 'arrow', t: 'text', i: 'image', p: 'pen', f: 'frame', c: 'component' };
        if (!e.ctrlKey && !e.metaKey && tools[e.key]) this.setTool(tools[e.key]);
      });
      document.addEventListener('keyup', e => {
        if (e.key === ' ') { this.spaceDown = false; this.svg.style.cursor = 'default'; }
      });
    },

    // ── Save / Load ──
    bindModal() {
      document.getElementById('uxc-my-designs-btn')?.addEventListener('click', () => {
        document.getElementById('uxc-designs-modal').style.display = 'flex';
      });
      document.getElementById('uxc-modal-close')?.addEventListener('click', () => {
        document.getElementById('uxc-designs-modal').style.display = 'none';
      });
      document.getElementById('uxc-modal-backdrop')?.addEventListener('click', () => {
        document.getElementById('uxc-designs-modal').style.display = 'none';
      });
      document.getElementById('uxc-new-design-btn')?.addEventListener('click', () => {
        this.newDesign();
        document.getElementById('uxc-designs-modal').style.display = 'none';
      });

      // Load buttons
      document.querySelectorAll('.uxc-load-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.loadDesign(parseInt(btn.dataset.id));
          document.getElementById('uxc-designs-modal').style.display = 'none';
        });
      });

      // Delete buttons
      document.querySelectorAll('.uxc-delete-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          if (confirm('Delete this design?')) this.deleteDesign(parseInt(btn.dataset.id), btn);
        });
      });

      document.getElementById('uxc-save-btn')?.addEventListener('click', () => this.triggerSave());
    },

    newDesign() {
      this.elements = [];
      this.layer.innerHTML = '';
      this.clearOverlay();
      this.selectElement(null);
      this.currentDesignId = null;
      document.getElementById('uxc-design-title').value = 'Untitled Design';
      this.saveHistory();
    },

    triggerSave() {
      const settings = drupalSettings?.uxCanvas;
      if (!settings?.isLoggedIn) { this.showToast('Log in to save designs'); return; }

      const title = document.getElementById('uxc-design-title')?.value || 'Untitled Design';
      const thumbnail = this.generateThumbnail();

      fetch(settings.saveUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': settings.csrfToken },
        body: JSON.stringify({ id: this.currentDesignId, title, canvas: this.elements, thumbnail }),
      })
        .then(r => r.json())
        .then(data => {
          if (data.success) {
            this.currentDesignId = data.id;
            this.showToast('Design saved!');
          } else {
            this.showToast('Save failed');
          }
        })
        .catch(() => this.showToast('Save failed'));
    },

    loadDesign(id) {
      const settings = drupalSettings?.uxCanvas;
      if (!settings?.isLoggedIn) return;

      fetch(`${settings.loadUrl}/${id}`)
        .then(r => r.json())
        .then(data => {
          if (data.canvas) {
            this.elements = data.canvas;
            this.currentDesignId = data.id;
            document.getElementById('uxc-design-title').value = data.title || 'Untitled';
            this.redrawAll();
            this.updateLayersList();
            this.saveHistory();
            this.showToast('Design loaded!');
          }
        })
        .catch(() => this.showToast('Load failed'));
    },

    deleteDesign(id, btn) {
      const settings = drupalSettings?.uxCanvas;
      fetch(`${settings.deleteUrl}/${id}`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': settings.csrfToken },
      })
        .then(r => r.json())
        .then(data => {
          if (data.success) {
            btn.closest('.uxc-design-card')?.remove();
            if (this.currentDesignId === id) this.newDesign();
            this.showToast('Design deleted');
          }
        });
    },

    generateThumbnail() {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 200;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#f0f2f5';
        ctx.fillRect(0, 0, 320, 200);
        const serializer = new XMLSerializer();
        const svgStr = serializer.serializeToString(this.svg);
        const blob = new Blob([svgStr], { type: 'image/svg+xml' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.src = url;
        return canvas.toDataURL('image/jpeg', 0.6);
      } catch (e) { return ''; }
    },

    // ── Toast ──
    showToast(msg) {
      const t = document.getElementById('uxc-toast');
      if (!t) return;
      t.textContent = msg;
      t.classList.add('show');
      setTimeout(() => t.classList.remove('show'), 2800);
    },
  };

  window.UXCanvas = UXCanvas;

})(Drupal, drupalSettings, once);
