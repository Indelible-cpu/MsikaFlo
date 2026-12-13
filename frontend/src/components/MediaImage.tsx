import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { isMediaRef, resolveMediaUrl } from '../services/mediaService';

interface MediaImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  fallback?: React.ReactNode;
}

export default function MediaImage({ src, fallback = null, ...props }: MediaImageProps) {
  const [resolved, setResolved] = useState<string>(() => (src && !isMediaRef(src) ? src : ''));

  useEffect(() => {
    let active = true;
    if (!src) {
      setResolved('');
      return;
    }
    if (!isMediaRef(src)) {
      setResolved(src);
      return;
    }
    resolveMediaUrl(src).then((url) => {
      if (active) setResolved(url);
    });
    return () => {
      active = false;
    };
  }, [src]);

  if (!resolved) return <>{fallback}</>;
  return <img src={resolved} {...props} />;
}
