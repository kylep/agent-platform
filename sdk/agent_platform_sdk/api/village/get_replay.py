from http import HTTPStatus
from typing import Any
from urllib.parse import quote

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.http_validation_error import HTTPValidationError
from ...types import UNSET, Response, Unset


def _get_kwargs(
    ref: str,
    *,
    include_test: bool | Unset = False,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["include_test"] = include_test

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api/village/replay/{ref}".format(
            ref=quote(str(ref), safe=""),
        ),
        "params": params,
    }

    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Any | HTTPValidationError | None:
    if response.status_code == 200:
        response_200 = response.json()
        return response_200

    if response.status_code == 422:
        response_422 = HTTPValidationError.from_dict(response.json())

        return response_422

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[Any | HTTPValidationError]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    ref: str,
    *,
    client: AuthenticatedClient | Client,
    include_test: bool | Unset = False,
) -> Response[Any | HTTPValidationError]:
    """Get Replay

     A closed session to scrub or play: frames from its snapshots, its
    public story events, the pauses (== Today so far), each character's
    shared moment and the things to outline at the end. `latest` skips test
    sessions unless `include_test` or none other exists.

    Args:
        ref (str):
        include_test (bool | Unset):  Default: False.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | HTTPValidationError]
    """

    kwargs = _get_kwargs(
        ref=ref,
        include_test=include_test,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    ref: str,
    *,
    client: AuthenticatedClient | Client,
    include_test: bool | Unset = False,
) -> Any | HTTPValidationError | None:
    """Get Replay

     A closed session to scrub or play: frames from its snapshots, its
    public story events, the pauses (== Today so far), each character's
    shared moment and the things to outline at the end. `latest` skips test
    sessions unless `include_test` or none other exists.

    Args:
        ref (str):
        include_test (bool | Unset):  Default: False.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Any | HTTPValidationError
    """

    return sync_detailed(
        ref=ref,
        client=client,
        include_test=include_test,
    ).parsed


async def asyncio_detailed(
    ref: str,
    *,
    client: AuthenticatedClient | Client,
    include_test: bool | Unset = False,
) -> Response[Any | HTTPValidationError]:
    """Get Replay

     A closed session to scrub or play: frames from its snapshots, its
    public story events, the pauses (== Today so far), each character's
    shared moment and the things to outline at the end. `latest` skips test
    sessions unless `include_test` or none other exists.

    Args:
        ref (str):
        include_test (bool | Unset):  Default: False.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Any | HTTPValidationError]
    """

    kwargs = _get_kwargs(
        ref=ref,
        include_test=include_test,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    ref: str,
    *,
    client: AuthenticatedClient | Client,
    include_test: bool | Unset = False,
) -> Any | HTTPValidationError | None:
    """Get Replay

     A closed session to scrub or play: frames from its snapshots, its
    public story events, the pauses (== Today so far), each character's
    shared moment and the things to outline at the end. `latest` skips test
    sessions unless `include_test` or none other exists.

    Args:
        ref (str):
        include_test (bool | Unset):  Default: False.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Any | HTTPValidationError
    """

    return (
        await asyncio_detailed(
            ref=ref,
            client=client,
            include_test=include_test,
        )
    ).parsed
