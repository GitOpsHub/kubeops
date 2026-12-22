import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError, errorMessage } from '../../api/client'
import type { Cluster } from '../../api/inventory'
import {
  createApplicationOnboarding,
  getOnboardingClusters,
  getOnboardingDefaults,
} from '../../api/onboarding'
import { useToast } from '../../components/ui/toast-context'
import { usePolledResource } from '../../hooks/usePolledResource'
import { plural } from '../../lib/format'
import { plannedResources, releasePlan } from './onboarding-plan'
import {
  clearDraft,
  compareClusters,
  deploymentScope,
  emptyDraft,
  fieldSteps,
  firstInvalidStep,
  hasDraftContent,
  loadDraft,
  saveDraft,
  scopeChoices,
  sentence,
  serverErrorField,
  stepIndex,
  validateStep,
  wizardSteps,
  type FieldErrors,
  type FieldId,
  type StepId,
  type WizardDraft,
} from './onboarding-wizard'

// Where focus goes when a field needs attention. Targets has no single
// control, so its step's anchor is the nearest useful stop.
export const fieldControlIds: Record<FieldId, string> = {
  name: 'onboarding-name',
  environment: 'onboarding-environment',
  region: 'onboarding-region',
  clusters: 'onboarding-targets-anchor',
  values: 'onboarding-values',
}

function initialDraft() {
  const stored = loadDraft()
  if (!stored) return { draft: emptyDraft(), restored: false }
  // Resume where the operator was, but never past a step that is not valid.
  const invalid = firstInvalidStep(stored)
  const step = invalid && stepIndex(invalid) < stepIndex(stored.step) ? invalid : stored.step
  return { draft: { ...stored, step }, restored: hasDraftContent(stored) }
}

function firstField(errors: FieldErrors) {
  return (Object.keys(fieldSteps) as FieldId[]).find((field) => errors[field])
}

/**
 * The wizard's state: the draft and its place in the steps, what the API
 * offers to choose from, where errors and focus go, and the submission.
 */
export function useOnboardingWizard() {
  const navigate = useNavigate()
  const toast = useToast()
  const [initial] = useState(initialDraft)
  const [draft, setDraft] = useState<WizardDraft>(initial.draft)
  const [restored, setRestored] = useState(initial.restored)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const pendingFocus = useRef<string | null>(null)
  const focusedStep = useRef(initial.draft.step)

  const loadClusters = useCallback(async (signal: AbortSignal) => {
    const clusters = await getOnboardingClusters(signal)
    return clusters.filter((cluster) => !cluster.removedAt)
  }, [])
  const clustersQuery = usePolledResource(loadClusters)
  const loadDefaults = useCallback((signal: AbortSignal) => getOnboardingDefaults(signal), [])
  const defaultsQuery = usePolledResource(loadDefaults)
  const defaults = defaultsQuery.data
  const { environments, regions } = scopeChoices(defaults)

  // The base values are not editable during onboarding: the chart defaults are
  // submitted as-is, so an empty string means they have not loaded.
  const valuesYaml = defaults?.valuesYaml ?? ''
  const valuesRepositoryBaseUrl = defaults?.valuesRepositoryBaseUrl ?? ''
  const valuesRevision = defaults?.valuesRevision ?? ''

  const { name, environment, region, step } = draft
  const scope = deploymentScope(environment, region)
  const currentIndex = stepIndex(step)

  // A draft or an older default can name a scope the API no longer offers.
  useEffect(() => {
    if (!defaults) return
    setDraft((currentDraft) => {
      const next = { ...currentDraft }
      if (!environments.includes(next.environment)) next.environment = environments[0]
      if (!regions.includes(next.region)) next.region = regions[0]
      return next.environment === currentDraft.environment && next.region === currentDraft.region
        ? currentDraft
        : next
    })
    // The lists are derived from `defaults`; depending on it alone avoids a loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaults])

  // A restored selection can outlive a cluster that has since been removed.
  useEffect(() => {
    const clusters = clustersQuery.data
    if (!clusters) return
    const known = new Set(clusters.map((cluster) => cluster.id))
    setDraft((currentDraft) =>
      currentDraft.clusterIds.every((id) => known.has(id))
        ? currentDraft
        : { ...currentDraft, clusterIds: currentDraft.clusterIds.filter((id) => known.has(id)) },
    )
  }, [clustersQuery.data])

  useEffect(() => saveDraft(draft), [draft])

  // Moving between steps puts the keyboard on the new step's heading, or on
  // the field that sent the operator back.
  useEffect(() => {
    // Compared with the last step rather than a mount flag, which StrictMode's
    // double effect would defeat and steal focus on first load.
    if (focusedStep.current === step) return
    focusedStep.current = step
    const target = pendingFocus.current
    pendingFocus.current = null
    const element = target ? document.getElementById(target) : headingRef.current
    element?.focus()
  }, [step])

  const clusters = useMemo(
    () => [...(clustersQuery.data ?? [])].sort(compareClusters),
    [clustersQuery.data],
  )
  const selectedClusters = useMemo(() => {
    const byId = new Map(clusters.map((cluster) => [cluster.id, cluster]))
    return draft.clusterIds
      .map((id) => byId.get(id))
      .filter((cluster): cluster is Cluster => Boolean(cluster))
  }, [clusters, draft.clusterIds])

  const acceptedName = Object.keys(validateStep('application', draft)).length === 0 ? name : ''
  const resources = useMemo(
    () =>
      plannedResources(
        acceptedName,
        environment,
        region,
        valuesYaml,
        valuesRepositoryBaseUrl,
        valuesRevision,
      ),
    [acceptedName, environment, region, valuesRepositoryBaseUrl, valuesRevision, valuesYaml],
  )
  const plan = useMemo(
    () =>
      releasePlan({
        name: acceptedName,
        environment,
        region,
        clusters: selectedClusters,
        valuesYaml,
        valuesRepositoryBaseUrl,
        valuesRevision,
      }),
    [
      acceptedName,
      environment,
      region,
      selectedClusters,
      valuesRepositoryBaseUrl,
      valuesRevision,
      valuesYaml,
    ],
  )

  function update(patch: Partial<WizardDraft>, fields: FieldId[] = []) {
    setDraft((currentDraft) => ({ ...currentDraft, ...patch }))
    if (fields.length > 0) {
      setErrors((currentErrors) => {
        const next = { ...currentErrors }
        for (const field of fields) delete next[field]
        return next
      })
    }
    setFormError('')
  }

  /** Typed again, or cleared on purpose: either way nothing is lost any more. */
  function setOverride(value: string) {
    update(
      {
        regionValues: { ...draft.regionValues, [region]: value },
        lostOverrides: draft.lostOverrides.filter((item) => item !== region),
      },
      ['values'],
    )
  }

  function goTo(target: StepId, focusField?: FieldId) {
    pendingFocus.current = focusField ? fieldControlIds[focusField] : null
    if (target === step && focusField) {
      document.getElementById(fieldControlIds[focusField])?.focus()
    }
    setDraft((currentDraft) => ({ ...currentDraft, step: target }))
  }

  function showErrors(stepErrors: FieldErrors, target: StepId) {
    setErrors((currentErrors) => ({ ...currentErrors, ...stepErrors }))
    goTo(target, firstField(stepErrors))
  }

  function next() {
    const stepErrors = validateStep(step, draft)
    if (Object.keys(stepErrors).length > 0) {
      showErrors(stepErrors, step)
      return
    }
    goTo(wizardSteps[currentIndex + 1].id)
  }

  function back() {
    if (currentIndex > 0) goTo(wizardSteps[currentIndex - 1].id)
  }

  function startOver() {
    clearDraft()
    setDraft(emptyDraft(environments[0], regions[0]))
    setErrors({})
    setFormError('')
    setRestored(false)
  }

  async function onboard() {
    const invalid = firstInvalidStep(draft)
    if (invalid) {
      showErrors(validateStep(invalid, draft), invalid)
      return
    }
    if (!valuesYaml.trim()) {
      setFormError('Helm chart defaults could not be loaded. Reload the page and try again.')
      return
    }
    setSubmitting(true)
    try {
      const override = draft.regionValues[region]
      // Key order is part of the contract; the backend's request log and the
      // tests compare the body byte for byte.
      const record = await createApplicationOnboarding({
        name,
        namespace: name,
        environment,
        region,
        clusterIds: draft.clusterIds,
        valuesYaml,
        regionValues: override?.trim() ? { [region]: override } : {},
      })
      clearDraft()
      toast.success(`${name} onboarding started`, {
        description: `Deploying to ${plural(draft.clusterIds.length, 'cluster')} in ${scope}.`,
      })
      // Deployment may still be progressing; the detail route polls until it settles.
      void navigate(`/applications/${record.id}`)
    } catch (submitError) {
      const message = errorMessage(submitError, 'Application could not be onboarded')
      const field =
        submitError instanceof ApiError ? serverErrorField(submitError.status, message) : null
      if (field) {
        showErrors({ [field]: sentence(message) }, fieldSteps[field])
      } else {
        setFormError(message)
      }
    } finally {
      setSubmitting(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (submitting) return
    if (step === 'review') void onboard()
    else next()
  }

  return {
    draft,
    update,
    setOverride,
    errors,
    formError,
    restored,
    dismissRestored: () => setRestored(false),
    startOver,
    submitting,
    submit,
    back,
    goTo,
    headingRef,
    current: wizardSteps[currentIndex],
    isFirstStep: currentIndex === 0,
    defaults,
    defaultsQuery,
    valuesYaml,
    environments,
    regions,
    clusters,
    clustersQuery,
    selectedClusters,
    resources,
    plan,
  }
}

export type OnboardingWizard = ReturnType<typeof useOnboardingWizard>
