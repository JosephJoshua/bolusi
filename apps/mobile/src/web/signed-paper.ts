// A made-up photo of a nota signed on paper, for the check of a signature taken from paper: yellow
// carbon paper on a table, with ruled lines, print beside the signature and a shadow over it.
import type { PaperPhoto } from '@bolusi/device/media/paper-signature';

const WIDTH = 1200;
const HEIGHT = 1600;

function draw(signed: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new Error('no canvas to draw the paper on');
  context.fillStyle = '#6b4a32';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.translate(WIDTH / 2, HEIGHT / 2);
  context.rotate(-0.04);
  context.fillStyle = '#ecd98a';
  context.fillRect(-520, -720, 1040, 1440);
  context.strokeStyle = '#9fa7b5';
  context.lineWidth = 2;
  for (let y = -380; y < 700; y += 72) {
    context.beginPath();
    context.moveTo(-470, y);
    context.lineTo(470, y);
    context.stroke();
  }
  context.fillStyle = '#39405a';
  context.font = '600 54px sans-serif';
  context.fillText('NOTA SERVIS', -470, -600);
  context.font = '34px sans-serif';
  context.fillText('Tanda terima HP', -470, -530);
  context.fillText('Penerima,', -300, -120);
  if (signed) {
    context.strokeStyle = '#25347f';
    context.lineWidth = 7;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(-270, 120);
    context.bezierCurveTo(-210, -120, -130, -90, -190, 60);
    context.bezierCurveTo(-230, 170, -300, 150, -170, 40);
    context.bezierCurveTo(-90, -30, -60, 130, -20, 30);
    context.bezierCurveTo(10, -30, 30, 120, 70, 30);
    context.bezierCurveTo(100, -40, 110, 110, 160, 20);
    context.bezierCurveTo(220, -60, 200, 120, 320, 10);
    context.moveTo(-240, 170);
    context.bezierCurveTo(-60, 130, 120, 140, 300, 110);
    context.stroke();
  }
  context.resetTransform();
  const light = context.createLinearGradient(0, 0, WIDTH, HEIGHT);
  light.addColorStop(0, 'rgba(0,0,0,0)');
  light.addColorStop(0.45, 'rgba(0,0,0,0.05)');
  light.addColorStop(0.65, 'rgba(0,0,0,0.4)');
  light.addColorStop(1, 'rgba(0,0,0,0.5)');
  context.fillStyle = light;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  return canvas;
}

export function signedPaper(signed: boolean): PaperPhoto {
  const whole = draw(signed);
  return {
    uri: whole.toDataURL('image/jpeg', 0.85),
    width: WIDTH,
    height: HEIGHT,
    read: (region, longest) => {
      const width = region.width * WIDTH;
      const height = region.height * HEIGHT;
      const scale = Math.min(1, longest / Math.max(width, height));
      const part = document.createElement('canvas');
      part.width = Math.round(width * scale);
      part.height = Math.round(height * scale);
      const context = part.getContext('2d', { willReadFrequently: true });
      if (context === null) return Promise.reject(new Error('no canvas to read the paper with'));
      const { x, y } = region;
      context.drawImage(
        whole,
        ...([x * WIDTH, y * HEIGHT, width, height] as const),
        ...([0, 0, part.width, part.height] as const),
      );
      const { data } = context.getImageData(0, 0, part.width, part.height);
      return Promise.resolve({ width: part.width, height: part.height, channels: 4, data });
    },
  };
}
