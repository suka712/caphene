<script setup lang="ts">
import type { ClassDetail } from "~/types/class";

definePageMeta({
  middleware: ["require-auth", "require-profile"],
  layout: "internal",
});

const route = useRoute();
const classId = Number(route.params.classId);
const {
  public: { apiBase },
} = useRuntimeConfig();

const { data, error } = await useAsyncData(
  `class-edit-${classId}`,
  () =>
    $fetch<ClassDetail>(`${apiBase}/classes/${classId}`, {
      credentials: "include",
    }),
  { lazy: true },
);

const save = async (fields: Record<string, unknown>) => {
  await $fetch(`${apiBase}/classes/${classId}`, {
    method: "PUT",
    credentials: "include",
    body: fields,
  });
  await navigateTo(`/classes/${classId}?tab=members`, { replace: true });
};
</script>

<template>
  <div class="h-full flex flex-col">
    <div
      class="shrink-0 px-6 py-4 border-b border-primary/10 flex items-center gap-3"
    >
      <NuxtLink :to="`/classes/${classId}?tab=members`" aria-label="Back">
        <Button
          variant="ghost"
          size="icon"
          tabindex="-1"
          class="size-10 rounded-xl hover:bg-secondary transition-colors"
        >
          <Icon name="lucide:arrow-left" size="20" />
        </Button>
      </NuxtLink>
      <h1 class="text-xl font-black tracking-tight text-primary">Edit class</h1>
    </div>
    <div class="flex-1 min-h-0 overflow-y-auto p-6">
      <p v-if="error" class="text-sm font-bold text-muted-foreground">
        This class didn't load. Go back and try again.
      </p>
      <ClassForm
        v-else-if="data"
        :initial="data"
        submit-label="Save"
        :submit="save"
      />
      <Skeleton v-else class="h-60 rounded-2xl" />
    </div>
  </div>
</template>
