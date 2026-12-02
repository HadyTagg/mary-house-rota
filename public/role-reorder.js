// A collapsed group's grip works with a mouse, touch, pen or arrow keys.
export function installRoleReordering(root, save) {
  let saving = false;
  async function move(source, target, position) {
    if (saving || !target || target === source || !source.isConnected) return;
    saving = true;
    try {
      await save(source.dataset.roleKey, target.dataset.roleKey, position);
    } finally {
      saving = false;
    }
  }

  root.addEventListener("keydown", event => {
    if (!event.target.matches(".role-grip")) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const source = event.target.closest(".role-row");
    const rows = [...source.parentElement.querySelectorAll(".role-row")];
    const up = event.key === "ArrowUp";
    move(source, rows[rows.indexOf(source) + (up ? -1 : 1)], up ? "before" : "after");
  });

  root.addEventListener("pointerdown", start => {
    const source = start.target.closest(".role-row");
    const grip = source?.querySelector(".role-grip");
    if (!grip || saving || !start.isPrimary || start.button !== 0) return;
    // Leave ordinary touch scrolling available outside the grip.
    if (start.pointerType !== "mouse" && !grip.contains(start.target)) return;
    const control = start.target.closest("button") || source;
    const scroller = source.closest(".scroller");
    let x = start.clientX, y = start.clientY, target, position, frame, dragging = false;

    function locate() {
      target?.removeAttribute("data-drop");
      target = null;
      const row = document.elementFromPoint(x, y)?.closest("tr");
      if (!row || row.parentElement !== source.parentElement) return;
      // Over a staff member, insert after their entire group.
      let group = row;
      while (group && !group.matches(".role-row")) group = group.previousElementSibling;
      if (!group || group === source) return;
      const box = group.getBoundingClientRect();
      position = row === group && y < box.top + box.height / 2 ? "before" : "after";
      target = group;
      target.dataset.drop = position;
    }
    function track() {
      if (!grip.isConnected) { finish(); return; }
      const box = scroller.getBoundingClientRect();
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
        const headBottom = source.closest("table").tHead.getBoundingClientRect().bottom;
        if (y < headBottom + 20) scroller.scrollTop -= 8;
        else if (y > box.bottom - 24) scroller.scrollTop += 8;
      }
      locate();
      frame = requestAnimationFrame(track);
    }
    function motion(event) {
      if (event.pointerId !== start.pointerId) return;
      x = event.clientX;
      y = event.clientY;
      if (!dragging && Math.hypot(x-start.clientX, y-start.clientY) >= 4) {
        dragging = true;
        source.classList.add("role-dragging");
        track();
      }
    }
    function finish(event) {
      if (event && event.pointerId !== start.pointerId) return;
      cancelAnimationFrame(frame);
      if (dragging && control !== grip && event?.type === "pointerup") {
        // The click following a drag on the label must not expand the moved group.
        const suppress = click => click.stopImmediatePropagation();
        control.addEventListener("click", suppress, {capture:true, once:true});
        setTimeout(() => control.removeEventListener("click", suppress, true), 0);
      }
      if (dragging && event?.type === "pointerup") {
        x = event.clientX;
        y = event.clientY;
        locate();
        move(source, target, position);
      }
      target?.removeAttribute("data-drop");
      source.classList.remove("role-dragging");
      control.removeEventListener("pointermove", motion);
      control.removeEventListener("pointerup", finish);
      control.removeEventListener("lostpointercapture", finish);
      control.removeEventListener("pointercancel", finish);
    }
    control.setPointerCapture(start.pointerId);
    control.addEventListener("pointermove", motion);
    control.addEventListener("pointerup", finish);
    control.addEventListener("lostpointercapture", finish);
    control.addEventListener("pointercancel", finish);
  });
}
