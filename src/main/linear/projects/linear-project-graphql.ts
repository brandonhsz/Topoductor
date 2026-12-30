// Why: agent listings read every page, so they skip the heavy fields they never return.
const topoProjectSummaryFields = (listSize?: number): string => `
  id
  slugId
  name
  url
  color
  icon
  updatedAt
  status {
    id
    name
    type
    color
  }
  teams(first: ${listSize ?? 10}) {
    nodes {
      id
      name
      key
    }
  }
`

const topoProjectExtraFields = (listSize?: number): string => `
  description
  content
  health
  priority
  priorityLabel
  progress
  scope
  issueCountHistory
  completedIssueCountHistory
  startDate
  targetDate
  createdAt
  completedAt
  canceledAt
  startedAt
  lead {
    id
    displayName
    avatarUrl
  }
  members(first: ${listSize ?? 10}) {
    nodes {
      id
      displayName
      avatarUrl
    }
  }
  labels(first: ${listSize ?? 20}) {
    nodes {
      id
      name
      color
    }
  }
`

export const TOPO_PROJECT_FIELDS = `
  ${topoProjectSummaryFields()}
  ${topoProjectExtraFields()}
`

const TOPO_PROJECT_LIST_FIELDS = `
  ${topoProjectSummaryFields()}
  ... @include(if: $detail) {
    ${topoProjectExtraFields()}
  }
`

// One project can afford its full lists; in a page of projects each would be multiplied.
const PROJECT_DETAIL_LIST_SIZE = 100

export const TOPO_PROJECT_DETAIL_FIELDS = `
  ${topoProjectSummaryFields(PROJECT_DETAIL_LIST_SIZE)}
  ${topoProjectExtraFields(PROJECT_DETAIL_LIST_SIZE)}
  projectMilestones(first: ${PROJECT_DETAIL_LIST_SIZE}) {
    nodes {
      id
      name
      status
      targetDate
      progress
    }
  }
  externalLinks(first: ${PROJECT_DETAIL_LIST_SIZE}) {
    nodes {
      id
      label
      url
    }
  }
  lastUpdate {
    id
    body
    health
    url
    createdAt
    updatedAt
    user {
      id
      displayName
      avatarUrl
    }
  }
`

export const TOPO_ISSUE_FIELDS = `
  id
  identifier
  title
  branchName
  description
  url
  priority
  estimate
  dueDate
  updatedAt
  labelIds
  state {
    name
    type
    color
    position
  }
  team {
    id
    name
    key
  }
  assignee {
    id
    displayName
    avatarUrl
  }
  labels(first: 50) {
    nodes {
      id
      name
    }
  }
`

export const PROJECTS_QUERY = `
  query TopoLinearProjects(
    $first: Int
    $after: String
    $filter: ProjectFilter
    $orderBy: PaginationOrderBy
    $detail: Boolean = true
  ) {
    projects(first: $first, after: $after, filter: $filter, orderBy: $orderBy) {
      nodes {
        ${TOPO_PROJECT_LIST_FIELDS}
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`

export const SEARCH_PROJECTS_QUERY = `
  query TopoLinearProjectSearch(
    $term: String!
    $first: Int
    $after: String
    $detail: Boolean = true
  ) {
    searchProjects(term: $term, first: $first, after: $after) {
      nodes {
        ${TOPO_PROJECT_LIST_FIELDS}
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`

export const PROJECT_QUERY = `
  query TopoLinearProject($id: String!) {
    project(id: $id) {
      ${TOPO_PROJECT_DETAIL_FIELDS}
    }
  }
`

export const CREATE_PROJECT_MUTATION = `
  mutation TopoLinearProjectCreate($input: ProjectCreateInput!) {
    projectCreate(input: $input) {
      success
      project {
        ${TOPO_PROJECT_DETAIL_FIELDS}
      }
    }
  }
`

export const PROJECT_ISSUES_QUERY = `
  query TopoLinearProjectIssues(
    $id: String!,
    $first: Int,
    $after: String,
    $orderBy: PaginationOrderBy
  ) {
    project(id: $id) {
      issues(first: $first, after: $after, orderBy: $orderBy) {
        nodes {
          ${TOPO_ISSUE_FIELDS}
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`

export const PROJECT_TEAMS_QUERY = `
  query TopoLinearProjectTeams($id: String!, $first: Int, $after: String) {
    project(id: $id) {
      teams(first: $first, after: $after) {
        nodes {
          id
          name
          key
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`
