export interface CreateDraftPrInput {
  token: string;
  owner: string;
  repo: string;
  title: string;
  head: string;
  base: string;
  body: string;
}

export interface DraftPrResult {
  number: number;
  url: string;
}

export async function createDraftPullRequest(input: CreateDraftPrInput): Promise<DraftPrResult> {
  const response = await fetch(`https://api.github.com/repos/${input.owner}/${input.repo}/pulls`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${input.token}`,
      "content-type": "application/json",
      accept: "application/vnd.github+json",
      "user-agent": "auto-dev"
    },
    body: JSON.stringify({
      title: input.title,
      head: input.head,
      base: input.base,
      body: input.body,
      draft: true
    })
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`GitHub create draft PR failed (${response.status}): ${text}`);
  }

  const data = (await response.json()) as { number: number; html_url: string };
  return {
    number: data.number,
    url: data.html_url
  };
}
