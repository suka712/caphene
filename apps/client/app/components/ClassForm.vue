<script setup lang="ts">
import { toast } from "vue-sonner";
import { Textarea } from "@/components/ui/textarea";

type ClassFields = {
  name: string;
  subject: string;
  description: string;
  isPublic: boolean;
};

const props = defineProps<{
  initial?: ClassFields;
  submitLabel: string;
  submit: (fields: ClassFields) => Promise<void>;
}>();

const fields = reactive<ClassFields>({
  name: props.initial?.name ?? "",
  subject: props.initial?.subject ?? "",
  description: props.initial?.description ?? "",
  isPublic: props.initial?.isPublic ?? true,
});
const errors = ref<Record<string, string>>({});
const isSaving = ref(false);

const onSubmit = async () => {
  if (isSaving.value) return;
  isSaving.value = true;
  errors.value = {};
  try {
    await props.submit({ ...fields });
  } catch (e: any) {
    errors.value = e?.data?.fieldErrors ?? {};
    toast.error(e?.data?.message ?? "Couldn't save the class. Try again.");
  } finally {
    isSaving.value = false;
  }
};
</script>

<template>
  <form class="space-y-5" novalidate @submit.prevent="onSubmit">
    <div class="space-y-1.5">
      <label
        for="class-name"
        class="text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
      >
        Name
      </label>
      <Input
        id="class-name"
        v-model="fields.name"
        maxlength="60"
        placeholder="Friday C cram club"
        :aria-invalid="!!errors.name"
        class="h-12 rounded-2xl border-primary/10 bg-secondary/50 px-4 font-bold text-sm"
      />
      <p v-if="errors.name" class="text-xs font-bold text-destructive">
        {{ errors.name }}
      </p>
    </div>

    <div class="space-y-1.5">
      <label
        for="class-subject"
        class="text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
      >
        Subject
      </label>
      <Input
        id="class-subject"
        v-model="fields.subject"
        maxlength="40"
        placeholder="PRF192, JLPT N3, Marketing..."
        :aria-invalid="!!errors.subject"
        class="h-12 rounded-2xl border-primary/10 bg-secondary/50 px-4 font-bold text-sm"
      />
      <p v-if="errors.subject" class="text-xs font-bold text-destructive">
        {{ errors.subject }}
      </p>
    </div>

    <div class="space-y-1.5">
      <label
        for="class-description"
        class="text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
      >
        About (optional)
      </label>
      <Textarea
        id="class-description"
        v-model="fields.description"
        maxlength="500"
        placeholder="What you're working on and who should join"
        class="min-h-24 rounded-2xl border-primary/10 bg-secondary/50 px-4 py-3 font-bold text-sm"
      />
      <p v-if="errors.description" class="text-xs font-bold text-destructive">
        {{ errors.description }}
      </p>
    </div>

    <div
      class="p-4 rounded-xl bg-secondary/50 border border-primary/10 flex items-center justify-between gap-4"
    >
      <div class="space-y-1">
        <p class="text-sm font-black tracking-tight text-primary">
          Open to everyone
        </p>
        <p class="text-xs text-muted-foreground font-medium">
          {{
            fields.isPublic
              ? "Anyone on Caphene can find and join it"
              : "Only people with the invite link can join"
          }}
        </p>
      </div>
      <Switch
        :checked="fields.isPublic"
        aria-label="Open to everyone"
        @update:checked="fields.isPublic = $event"
      />
    </div>

    <Button
      type="submit"
      :disabled="isSaving"
      class="w-full h-12 rounded-2xl font-black gap-2 shadow-lg shadow-primary/10"
    >
      <Icon
        v-if="isSaving"
        name="svg-spinners:ring-resize"
        size="16"
        class="text-accent"
      />
      {{ submitLabel }}
    </Button>
  </form>
</template>
