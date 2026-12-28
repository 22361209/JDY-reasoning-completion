import { decodeQr } from "./qrDecoderCore";

self.onmessage = ({ data }: MessageEvent<ImageData>) => {
  self.postMessage(decodeQr(data));
};
