// Keep hit testing in layout coordinates, independent of the sliding cards.
export function walletDrag(grid, save) {
  if (grid.children.length < 2) return;
  grid.classList.add("sortable-wallets");
  grid.onpointerdown = event => {
    const item = event.target.closest(".wallet-tile, .arrange-row");
    if (!item || !event.isPrimary || event.button !== 0 ||
        event.target.closest("button, details, input, a") ||
        (event.pointerType !== "mouse" && !event.target.closest(".wallet-line, label"))) return;
    event.preventDefault();
    const original = [...grid.children];
    const start = item.getBoundingClientRect();
    const {clientX: x, clientY: y, pointerId} = event;
    const controller = new AbortController();
    const options = {signal:controller.signal};
    const motion = new Map();
    const scroller = grid.closest(".modal-card") || document.scrollingElement;
    let ghost, frame, pointer = event;
    grid.setPointerCapture(pointerId);

    function place() {
      const cards = [...grid.children].filter(node => node.matches(".wallet-tile, .arrange-row"));
      const from = cards.indexOf(item);
      const parent = item.offsetParent;
      if (from < 0 || !parent) return finish(false);
      const rect = parent.getBoundingClientRect();
      const px = pointer.clientX - rect.left;
      const py = pointer.clientY - rect.top;
      const to = cards.findIndex(node => px >= node.offsetLeft && px <= node.offsetLeft + node.offsetWidth &&
        py >= node.offsetTop && py <= node.offsetTop + node.offsetHeight);
      if (to < 0 || from === to) return;
      const before = cards.map(node => node.getBoundingClientRect());
      grid.insertBefore(item, from < to ? cards[to].nextSibling : cards[to]);
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      cards.forEach((node, i) => {
        if (node === item) return;
        motion.get(node)?.cancel();
        const after = node.getBoundingClientRect();
        const dx = before[i].left - after.left, dy = before[i].top - after.top;
        if (dx || dy) motion.set(node, node.animate([
          {transform:"translate("+dx+"px,"+dy+"px)"}, {transform:"none"}
        ], {duration:190, easing:"ease-out"}));
      });
    }
    function scroll() {
      if (!item.isConnected || !item.offsetParent) return finish(false);
      const {top,bottom} = scroller === document.scrollingElement ?
        {top:0,bottom:innerHeight} : scroller.getBoundingClientRect();
      const step = pointer.clientY < top + 46 ? -9 : pointer.clientY > bottom - 46 ? 9 : 0;
      if (step) {
        scroller.scrollTop += step;
        place();
      }
      if (ghost) frame = requestAnimationFrame(scroll);
    }
    function move(e) {
      if (e.pointerId !== pointerId) return;
      pointer = e;
      const dx = e.clientX-x, dy = e.clientY-y;
      if (!ghost) {
        if (Math.hypot(dx,dy) < 6) return;
        ghost = item.cloneNode(true);
        ghost.inert = true;
        ghost.classList.add("wallet-ghost");
        Object.assign(ghost.style, {left:start.left+"px",top:start.top+"px",width:start.width+"px",height:start.height+"px"});
        (grid.closest("dialog") || document.body).append(ghost);
        item.classList.add("wallet-slot");
        frame = requestAnimationFrame(scroll);
      }
      ghost.style.transform = "translate("+dx+"px,"+dy+"px)";
      place();
    }
    function finish(commit) {
      controller.abort();
      if (grid.hasPointerCapture(pointerId)) grid.releasePointerCapture(pointerId);
      if (!ghost) return;
      cancelAnimationFrame(frame);
      ghost.remove();
      ghost = null;
      item.classList.remove("wallet-slot");
      if (commit && item.isConnected) save([...grid.children].filter(node=>node.dataset.walletId));
      else {
        motion.forEach(animation=>animation.cancel());
        grid.append(...original);
      }
    }
    grid.addEventListener("pointermove", move, options);
    grid.addEventListener("pointerup", e=>{if(e.pointerId===pointerId) finish(true);}, options);
    grid.addEventListener("pointercancel", e=>{if(e.pointerId===pointerId) finish(false);}, options);
    grid.addEventListener("lostpointercapture", e=>{if(e.pointerId===pointerId) finish(false);}, options);
    window.addEventListener("blur", ()=>finish(false), options);
    window.addEventListener("keydown", e=>{
      if (e.key==="Escape") { e.preventDefault(); finish(false); }
    }, options);
  };
}
