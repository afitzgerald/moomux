<script setup>
import { useId } from "vue";

defineProps({ question: Object, options: Array, busy: Boolean });
const questionId = useId();
</script>

<template>
  <div class="chat-menu-body">
    <template v-if="question">
      <div v-if="question.header" class="chat-choice-header">{{ question.header }}</div>
      <div :id="questionId" class="chat-choice-question">{{ question.q }}</div>
    </template>
    <slot v-else />
    <div class="chat-menu-options" role="group" :aria-labelledby="question ? questionId : undefined">
      <button v-for="(option, i) in options" :key="i" type="button" :disabled="busy" @click="option.run()"
        :aria-label="question ? option.label : undefined"
        :aria-describedby="question?.options[i].description ? `${questionId}-${i}` : undefined">
        <template v-if="question">
          <span>
            <strong>{{ question.options[i].label }}</strong>
            <span v-if="question.options[i].description" :id="`${questionId}-${i}`" class="chat-ask-d">{{ question.options[i].description }}</span>
          </span>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6 6 6-6 6"/></svg>
        </template>
        <template v-else>{{ option.label }}</template>
      </button>
    </div>
  </div>
</template>
