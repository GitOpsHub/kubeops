import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  getResourceContainers,
  isMultiPodKind,
  type LogResourceRef,
  type ResourceContainer,
} from '../../api/argo'
import { isAbortError } from '../../api/client'
import { useToast } from '../../components/ui/toast-context'
import {
  buildMatcher,
  displayLine,
  downloadText,
  findMatches,
  formatLogText,
  levelCounts,
  logFileName,
  maxPodLabelLength,
  podNamePrefix,
  shortPodName,
  virtualizeThreshold,
  type MatchRange,
} from './log-format'
import { sinceOptions, type SinceOption } from './log-options'
import type { LogLevel } from './log-parse'
import { useLogStream } from './useLogStream'

/** Past this distance from the bottom, the reader has scrolled away from the tail. */
const bottomSlackPx = 24

type Options = {
  onboardingId: string
  targetId: string
  resource: LogResourceRef
  initialContainer?: string
  onContainerChange?: (container: string) => void
  capacity?: number
}

/** Rejects when the browser has already left on its own, which is as good. */
function leaveFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => undefined)
}

/** Everything behind the viewer: the stream, what is shown of it, and where. */
export function useLogViewer({
  onboardingId,
  targetId,
  resource,
  initialContainer = '',
  onContainerChange,
  capacity,
}: Options) {
  const toast = useToast()
  const multiPod = isMultiPodKind(resource.kind)
  const { kind, name, namespace = '' } = resource

  const [containers, setContainers] = useState<ResourceContainer[] | null>(null)
  const [container, setContainer] = useState(initialContainer)
  const [since, setSince] = useState<SinceOption>('tail')
  const [tailLines, setTailLines] = useState(500)
  const [previous, setPrevious] = useState(false)
  const [paused, setPaused] = useState(false)
  const [follow, setFollow] = useState(true)
  const [wrap, setWrap] = useState(false)
  const [rawJson, setRawJson] = useState(false)
  const [showTimestamps, setShowTimestamps] = useState(true)
  const [showPods, setShowPods] = useState(multiPod)
  const [levels, setLevels] = useState<LogLevel[]>([])
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [regex, setRegex] = useState(false)
  const [serverFilter, setServerFilter] = useState(false)
  const [appliedFilter, setAppliedFilter] = useState('')
  const [activeMatch, setActiveMatch] = useState(0)
  const [seenSeq, setSeenSeq] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const lastScrollTop = useRef(0)

  // The stream waits for the container list: a multi-container pod must be
  // asked for one container by name, or Kubernetes refuses the request.
  useEffect(() => {
    setContainers(null)
    const controller = new AbortController()
    getResourceContainers(onboardingId, targetId, { kind, name, namespace }, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return
        setContainers(items)
        setContainer((current) => {
          if (current && items.some((item) => item.name === current)) return current
          return (items.find((item) => !item.init) ?? items[0])?.name ?? ''
        })
      })
      .catch((error) => {
        // Without the list the server's default container is still worth a try.
        if (!isAbortError(error)) setContainers([])
      })
    return () => controller.abort()
  }, [onboardingId, targetId, kind, name, namespace])

  // Typing should not reconnect per keystroke when filtering on the server.
  useEffect(() => {
    if (!serverFilter) return
    const timer = setTimeout(() => setAppliedFilter(query.trim().slice(0, 256)), 500)
    return () => clearTimeout(timer)
  }, [query, serverFilter])

  const stream = useLogStream({
    onboardingId,
    targetId,
    resource: containers ? resource : null,
    container: container || undefined,
    tailLines,
    sinceSeconds: sinceOptions.find((option) => option.value === since)?.seconds,
    previous,
    filter: serverFilter && appliedFilter ? appliedFilter : undefined,
    paused,
    capacity,
  })
  const { lines } = stream

  const visible = useMemo(
    () =>
      levels.length ? lines.filter((line) => line.level && levels.includes(line.level)) : lines,
    [lines, levels],
  )
  const counts = useMemo(() => levelCounts(lines), [lines])
  const pods = useMemo(
    () => (showPods ? [...new Set(lines.map((line) => line.podName ?? ''))] : []),
    [lines, showPods],
  )
  const podPrefix = podNamePrefix(pods, multiPod ? `${name}-` : '')
  // Sized to the longest label, so two pods of a StatefulSet do not sit in a
  // column built for ReplicaSet hashes.
  const podWidth = Math.min(
    maxPodLabelLength,
    Math.max(3, ...pods.map((pod) => shortPodName(pod, podPrefix).length)),
  )
  const matcher = useMemo(
    () => buildMatcher(query, { caseSensitive, regex }),
    [query, caseSensitive, regex],
  )
  // Searched as displayed, so a match is always something that can be seen.
  const matches = useMemo(
    () =>
      matcher.pattern
        ? findMatches(
            visible.map((line) => displayLine(line, rawJson).text),
            matcher.pattern,
          )
        : [],
    [visible, matcher.pattern, rawJson],
  )
  const rangesByRow = useMemo(() => {
    const byRow = new Map<number, MatchRange[]>()
    for (const match of matches) {
      const ranges = byRow.get(match.row)
      if (ranges) ranges.push(match)
      else byRow.set(match.row, [match])
    }
    return byRow
  }, [matches])
  const currentMatch = matches.length ? Math.min(activeMatch, matches.length - 1) : -1
  const active = currentMatch >= 0 ? matches[currentMatch] : null

  const virtualize = visible.length >= virtualizeThreshold
  // The app does not run React Compiler, so the skipped memoisation this
  // rule warns about changes nothing here.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: virtualize ? visible.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 20,
    overscan: 24,
    getItemKey: (index) => visible[index]?.seq ?? index,
  })

  // Wrapping and columns change every row's height; measured sizes are stale.
  useEffect(() => {
    if (virtualize) virtualizer.measure()
  }, [wrap, rawJson, showTimestamps, showPods, virtualize, virtualizer])

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!follow || !element) return
    element.scrollTop = element.scrollHeight
    lastScrollTop.current = element.scrollTop
  }, [follow, visible, wrap, rawJson, showTimestamps, showPods])

  // Whether the browser is fullscreen because of this viewer, which then has
  // to undo it when it goes away: nothing else on the page would.
  const ownsFullscreen = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    const onChange = () => {
      if (document.fullscreenElement) return
      ownsFullscreen.current = false
      setFullscreen(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      mounted.current = false
      document.removeEventListener('fullscreenchange', onChange)
      if (ownsFullscreen.current) leaveFullscreen()
      ownsFullscreen.current = false
    }
  }, [])

  const lastSeq = lines.at(-1)?.seq ?? 0
  const newLines = follow ? 0 : Math.max(0, lastSeq - seenSeq)

  function stopFollowing() {
    if (!follow) return
    setFollow(false)
    setSeenSeq(lastSeq)
  }

  function jumpToLatest() {
    setFollow(true)
  }

  // Only a scroll that moved up counts as the reader leaving the tail: rows
  // growing underneath (measurement, wrapping) must not pause following.
  function onScroll() {
    const element = scrollRef.current
    if (!element) return
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    if (element.scrollTop < lastScrollTop.current - 1 && distance > bottomSlackPx) stopFollowing()
    else if (!follow && distance <= 2) setFollow(true)
    lastScrollTop.current = element.scrollTop
  }

  function onLogKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'End') {
      event.preventDefault()
      jumpToLatest()
    } else if (event.key === 'Home') {
      event.preventDefault()
      stopFollowing()
      if (scrollRef.current) scrollRef.current.scrollTop = 0
    }
  }

  function goToMatch(index: number) {
    if (!matches.length) return
    const next = (index + matches.length) % matches.length
    setActiveMatch(next)
    stopFollowing()
    const row = matches[next].row
    if (virtualize) {
      virtualizer.scrollToIndex(row, { align: 'center' })
    } else {
      scrollRef.current
        ?.querySelector(`[data-index="${row}"]`)
        ?.scrollIntoView?.({ block: 'center' })
    }
  }

  function toggleLevel(level: LogLevel) {
    setLevels((current) =>
      current.includes(level) ? current.filter((item) => item !== level) : [...current, level],
    )
  }

  function clearLines() {
    stream.clear()
    setSeenSeq(0)
  }

  function download() {
    downloadText(formatLogText(lines), logFileName(name, container))
  }

  async function copyVisible() {
    const text = formatLogText(visible, { timestamps: showTimestamps, pods: showPods })
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`Copied ${visible.length.toLocaleString()} lines`)
    } catch {
      toast.error('The logs could not be copied', {
        description: 'The browser did not allow access to the clipboard.',
      })
    }
  }

  // The whole document goes fullscreen with the viewer laid over it: menus and
  // toasts render at the end of the body, outside the viewer's own element.
  function toggleFullscreen() {
    if (fullscreen) {
      leaveFullscreen()
      return
    }
    void document.documentElement
      .requestFullscreen?.()
      .then(() => {
        // The viewer can be gone before the browser answers.
        if (!mounted.current) return leaveFullscreen()
        ownsFullscreen.current = true
        setFullscreen(true)
      })
      .catch(() => toast.error('The browser did not allow fullscreen.'))
  }

  function changeServerFilter(next: boolean) {
    setServerFilter(next)
    if (!next) setAppliedFilter('')
  }

  function changeQuery(next: string) {
    setQuery(next)
    setActiveMatch(0)
  }

  function chooseContainer(next: string) {
    setContainer(next)
    onContainerChange?.(next)
  }

  const canFullscreen = Boolean(document.fullscreenEnabled)

  return {
    stream,
    lines,
    visible,
    counts,
    podPrefix,
    podWidth,
    matcher,
    matches,
    rangesByRow,
    currentMatch,
    active,
    virtualizer: virtualize ? virtualizer : null,
    scrollRef,
    newLines,
    containers: containers ?? [],
    container,
    chooseContainer,
    since,
    setSince,
    tailLines,
    setTailLines,
    previous,
    setPrevious,
    paused,
    setPaused,
    follow,
    stopFollowing,
    jumpToLatest,
    wrap,
    setWrap,
    rawJson,
    setRawJson,
    showTimestamps,
    setShowTimestamps,
    showPods,
    setShowPods,
    levels,
    setLevels,
    toggleLevel,
    query,
    changeQuery,
    caseSensitive,
    setCaseSensitive,
    regex,
    setRegex,
    serverFilter,
    changeServerFilter,
    onScroll,
    onLogKeyDown,
    goToMatch,
    clearLines,
    download,
    copyVisible,
    canFullscreen,
    fullscreen,
    toggleFullscreen,
  }
}

export type LogView = Omit<ReturnType<typeof useLogViewer>, 'scrollRef'>
