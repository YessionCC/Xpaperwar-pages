// The inset uses the same normalized world coordinates as the camera and orders.
export class Overview {
  constructor(canvas, board, colors) {
    this.canvas = canvas;
    this.board = board;
    this.colors = colors;
    this.ctx = canvas.getContext('2d');
    this.base = document.createElement('canvas');
    this.base.width = canvas.width;
    this.base.height = canvas.height;
    const locate = (e) => {
      const b = canvas.getBoundingClientRect();
      board.focus({ x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height });
    };
    canvas.onpointerdown = (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      canvas.setPointerCapture(e.pointerId);
      locate(e);
    };
    canvas.onpointermove = (e) => {
      if (canvas.hasPointerCapture(e.pointerId)) locate(e);
    };
  }
  draw(state) {
    const { board, canvas, ctx } = this;
    if (!board.cache) return;
    const w = canvas.width,
      h = canvas.height;
    if (this.atlas !== board.cache) {
      this.atlas = board.cache;
      this.key = '';
      this.base.getContext('2d').drawImage(board.paper, 0, 0, w, h);
    }
    const view = board.viewport();
    const x = Math.max(0, view.x), y = Math.max(0, view.y);
    const v = { x, y, width: Math.min(1, view.x + view.width) - x,
      height: Math.min(1, view.y + view.height) - y };
    const key = [
      (board.showTerritory || board.placing) ? board.territory.key : null,
      v.x,
      v.y, v.width, v.height,
      ...state.nodes.map((n) => n.owner + ':' + n.building + ':' + (n.phase === 'battle')),
    ].join('/');
    if (this.key === key) return;
    this.key = key;
    ctx.drawImage(this.base, 0, 0);
    if (board.showTerritory || board.placing) ctx.drawImage(board.territory.canvas,0,0,w,h);
    ctx.fillStyle = '#0c160d66';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#eaf2d711';
    ctx.fillRect(v.x * w, v.y * h, v.width * w, v.height * h);
    for (const n of state.nodes) {
      const x = n.x * w,
        y = n.y * h,
        r = n.building ? 4.3 : 2.7;
      ctx.fillStyle = this.colors[n.owner] || '#bac2a5';
      if (n.capitalOf !== null) ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      else {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (n.phase === 'battle') {
        ctx.beginPath();
        ctx.arc(x, y, r + 3, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffdf8d';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }
    ctx.strokeStyle = '#f4e6b9';
    ctx.lineWidth = 2;
    ctx.strokeRect(v.x * w + 1, v.y * h + 1, v.width * w - 2, v.height * h - 2);
  }
}
