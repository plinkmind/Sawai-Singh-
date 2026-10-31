import { useState } from 'react';

// Your logo file in the public folder. Change this if your file has a different name.
export const LOGO_SRC = '/logoplinkmind.jpeg';

export default function Logo({ size = 36 }) {
  const [failed, setFailed] = useState(false);

  // if the image can't be found, show the "P" mark instead of a broken image
  if (failed) {
    return <div className="brand-mark" style={{ width: size, height: size }}>P</div>;
  }
  return <img src={LOGO_SRC} alt="PlinkMind" className="logo-img" style={{ height: size }} onError={() => setFailed(true)} />;
}
