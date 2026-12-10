<script setup>
import { useId } from "vue";

// The working mark: moomux's cow (ui/marks/cow.svg) filling with milk from the bottom up, again and
// again, while Claude works. The cow's outline is a mask, so the milk takes the accent color and the
// empty cow a faint one; the eyes and the prompt nose stay cut out at 16px.
const id = `chat-cow-${useId()}`;
</script>

<template>
  <svg class="chat-cow" viewBox="20 50 472 392" aria-hidden="true">
    <defs>
      <mask :id="id" maskUnits="userSpaceOnUse" x="20" y="50" width="472" height="392">
        <g fill="#fff" stroke="#fff" stroke-width="16" stroke-linejoin="round">
          <path d="M158 151C121 138 113 101 130 62C139 95 159 107 190 111Z" />
          <path d="M354 151C391 138 399 101 382 62C373 95 353 107 322 111Z" />
          <path d="M133 176C105 145 61 149 30 170C47 216 84 237 130 211Z" />
          <path d="M379 176C407 145 451 149 482 170C465 216 428 237 382 211Z" />
          <rect x="112" y="116" width="288" height="308" rx="66" />
          <rect x="140" y="325" width="232" height="104" rx="48" />
        </g>
        <g fill="#000"><circle cx="192" cy="254" r="24" /><circle cx="320" cy="254" r="24" /></g>
        <path d="M207 357L233 377L207 397M269 397H305" fill="none" stroke="#000" stroke-width="26" stroke-linecap="round" stroke-linejoin="round" />
      </mask>
    </defs>
    <g :mask="`url(#${id})`">
      <rect class="chat-cow-empty" x="20" y="50" width="472" height="392" />
      <g class="chat-cow-milk">
        <!-- Two waves wide, so sliding one wave sideways loops. -->
        <path class="chat-cow-wave" d="M-452 30q59-30 118 0t118 0t118 0t118 0t118 0t118 0t118 0t118 0V500H-452Z" />
      </g>
    </g>
  </svg>
</template>
