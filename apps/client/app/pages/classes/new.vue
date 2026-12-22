<script setup lang="ts">
definePageMeta({
  middleware: ["require-auth", "require-profile"],
  layout: "internal",
});

const {
  public: { apiBase },
} = useRuntimeConfig();

const create = async (fields: Record<string, unknown>) => {
  const { id } = await $fetch<{ id: number }>(`${apiBase}/classes`, {
    method: "POST",
    credentials: "include",
    body: fields,
  });
  await navigateTo(`/classes/${id}?tab=members`, { replace: true });
};
</script>

<template>
  <div class="h-full flex flex-col">
    <div
      class="shrink-0 px-6 py-4 border-b border-primary/10 flex items-center gap-3"
    >
      <NuxtLink to="/classes" aria-label="Back to classes">
        <Button
          variant="ghost"
          size="icon"
          tabindex="-1"
          class="size-10 rounded-xl hover:bg-secondary transition-colors"
        >
          <Icon name="lucide:arrow-left" size="20" />
        </Button>
      </NuxtLink>
      <h1 class="text-xl font-black tracking-tight text-primary">New class</h1>
    </div>
    <div class="flex-1 min-h-0 overflow-y-auto p-6">
      <ClassForm submit-label="Create class" :submit="create" />
    </div>
  </div>
</template>
