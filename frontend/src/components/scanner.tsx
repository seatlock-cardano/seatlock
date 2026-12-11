import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";

/** Reads QR codes with the camera. */
export function Scanner({ onRead }: { onRead: (text: string) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const read = useRef(onRead);
  read.current = onRead;
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let last = "";
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    const look = () => {
      if (stopped) return;
      const video = ref.current;
      if (video && context && video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth) {
        const scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = video.videoWidth * scale;
        canvas.height = video.videoHeight * scale;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = context.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(image.data, image.width, image.height, {
          inversionAttempts: "dontInvert",
        });
        if (code?.data && code.data !== last) {
          last = code.data;
          read.current(code.data);
        }
      }
      timer = setTimeout(look, 150);
    };

    (async () => {
      try {
        if (!navigator.mediaDevices) throw new Error("no camera");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        const video = ref.current;
        if (stopped || !video) return stream.getTracks().forEach((track) => track.stop());
        video.srcObject = stream;
        await video.play();
        look();
      } catch {
        if (!stopped) setProblem("The camera isn't available. Allow it, or find the seat below.");
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  if (problem) return <p className="notice">{problem}</p>;
  return <video ref={ref} className="scanner" muted playsInline aria-label="Camera" />;
}
