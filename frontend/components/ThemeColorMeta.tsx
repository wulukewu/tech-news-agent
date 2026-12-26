'use client';

import { useEffect } from 'react';
import { useTheme } from 'next-themes';

/**
 * ThemeColorMeta component
 * Dynamically updates the meta theme-color tag based on the current theme
 * Requirement 17.8: Update meta theme-color tag to match current theme
 */
export function ThemeColorMeta() {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    const color = resolvedTheme === 'light' ? '#f0f6fa' : '#020817';

    // Update or create the meta theme-color tag
    let metaThemeColor = document.querySelector('meta[name="theme-color"]');

    if (!metaThemeColor) {
      metaThemeColor = document.createElement('meta');
      metaThemeColor.setAttribute('name', 'theme-color');
      document.head.appendChild(metaThemeColor);
    }

    metaThemeColor.setAttribute('content', color);
  }, [resolvedTheme]);

  return null; // This component doesn't render anything
}
