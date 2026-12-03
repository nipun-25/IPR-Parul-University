'use client';

import React from 'react';
import { motion } from 'framer-motion';

/**
 * The patented seal with its "Certified Portal" badge, ported from the legacy portal's Footer.jsx
 * ("Innovation Seal Column"). The seal and the badge are one element, so they move and rotate together.
 * Framer Motion's default spring is used for every state change, as in the original.
 */
export function InnovationSeal() {
  return (
    <div className="md:col-span-1 flex items-center justify-center pb-6" data-testid="innovation-seal">
      <motion.div
        initial={{ opacity: 0, scale: 0.8, rotate: -20 }}
        whileInView={{ opacity: 1, scale: 1, rotate: -15 }}
        viewport={{ once: true }}
        whileHover={{ scale: 1.05, rotate: -10 }}
        className="relative"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/patented-seal.png"
          alt="Patented Seal"
          className="w-40 h-auto drop-shadow-xl mix-blend-multiply opacity-90"
        />
        <div className="absolute -bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap">
          <span className="text-[10px] font-black text-[#903636] uppercase tracking-[0.3em] bg-white/50 px-3 py-1 backdrop-blur-sm border border-[#903636]/20">
            Certified Portal
          </span>
        </div>
      </motion.div>
    </div>
  );
}
